# Suíte de QA do PostgreSQL / Neon — carteiras e pagamentos

Suíte executável que valida o PostgreSQL do sistema (Neon Serverless Postgres)
com foco em **contas, carteiras digitais e pagamentos**. Todo o trabalho acontece
em um schema isolado (`qa_wallet`) dentro de uma **branch descartável** do Neon.
Nenhum comando da suíte altera as tabelas da loja em `public`.

## O que é validado

| Etapa | Arquivo | O que prova |
| --- | --- | --- |
| 1 | `src/stage1.ts` | DDL, `CHECK` de saldo/limite, `UNIQUE` de idempotência, FK, imutabilidade do livro-razão, trigger de `version`, índices compostos |
| 2 | `src/stage2.ts` | 50 débitos simultâneos de R$ 100 em conta com R$ 150 (1 aprovado, 49 recusados), deadlock A↔B e locks ordenados, mesma `idempotency_key` em paralelo |
| 3 | `src/stage3.ts` | partition pruning mensal via `EXPLAIN (ANALYZE)`, RLS multi-tenant, CTE recursiva, window function de saldo acumulado, índice GIN em JSONB |
| 4 | `src/stage4.ts` | branching Neon (`test-stress-branch`), testes destrutivos na branch, cold start pós-suspensão, limite/monitoramento de CU, 1.000 conexões pooled vs. diretas |
| 5 | `src/stage5.ts` | queda de conexão no meio de transação (ROLLBACK real) e PITR restaurando para ~1 minuto antes de uma exclusão acidental |
| 6 | `src/stage6.ts` | auditoria final: `Σ créditos − Σ débitos = Σ saldos` com divergência **exatamente 0** |
| carga | `src/load.ts` | throughput, p50/p95/p99, erros e auditoria após carga concorrente |

Arquivos SQL:

- `sql/01_schema.sql` — schema, tabelas, constraints, índices e particionamento.
- `sql/02_functions.sql` — `fn_post_entry`, `fn_transfer` (idempotente e com locks
  ordenados), `fn_reverse_transfer`, triggers de versão e imutabilidade.
- `sql/03_partitions.sql` — criação idempotente de partições mensais.
- `sql/04_seed.sql` — usuários, contas e histórico em meses diferentes.
- `sql/05_rls.sql` — papel `qa_app_role` e policies por tenant.
- `sql/06_audit.sql` — view `v_audit_financial`.

## Resultados da execução (10/12/2026, branch descartável `qa-dev` no Neon)

| Etapa | Resultado | Destaques medidos |
| --- | --- | --- |
| Setup | **7/7** | schema recriado em ~0,7 s; 505 usuários, 5 contas, 7 partidas |
| 1 | **15/15** | UPDATE/DELETE no livro-razão → `23000`; saldo acima do limite → `23514`; `version` 1→2 |
| 2 | **21/21** | 50 débitos → **1 aprovada / 49 recusadas**, 0 erros, 388 ms; deadlock `40P01` detectado; 20/20 transferências cruzadas sem deadlock; 1 `transaction_id` idempotente |
| 3 | **18/18** | pruning só em `ledger_entries_2026_01`; RLS bloqueia INSERT/UPDATE cruzado com `42501`; GIN acha 52 usuários de risco |
| 4 | **20/20 + 1 skip** | **1000/1000 conexões pooled**; diretas 56/1000 (`53300`=944); cold start **673 ms** vs. quente **19 ms** (~35x); branch principal intacta; branch de teste excluída |
| 5 | **14/14** | sessão morta no meio da transação → saldo/destino intactos, 0 transações, 0 partidas órfãs; PITR trouxe o canário de volta e **não** trouxe o marcador posterior |
| Carga | **6/6** | 15.745 transferências em 20,1 s → **784,9 TPS**, p50 55 ms / p95 119 ms / p99 211 ms, 0 erros |
| 6 | **6/6** | `Σ créditos − Σ débitos − Σ saldos = 0` **exato** (`0.00`), 0 contas divergentes |

> O único `skip` é o histórico de CUs (`GET /consumption_history/projects`), que a
> API só expõe em planos Scale/Business/Enterprise. O Max CU da branch foi
> validado em `0.25`; o relatório de consumo por período fica pendente do plano.


## Segurança e custo (leia antes de rodar)

1. **Nunca aponte `QA_DATABASE_URL` para produção.** A suíte recusa rodar se a URL
   for idêntica a `DATABASE_URL`, a menos que você force `QA_ALLOW_PRODUCTION=1`
   (não recomendado).
2. Use uma **branch de teste**. `pnpm qa:branch` cria `qa-dev` com **Max CU = 0.25**.
3. A Etapa 4 cria e **exclui** a branch `test-stress-branch` automaticamente.
   Use `QA_KEEP_BRANCH=1` apenas para depurar.
4. A Etapa 5 cria `qa-pitr-source` e `qa-pitr-restore` e as exclui no final.
5. No painel do Neon, confirme o **Max CU** do projeto/branch. A suíte valida que
   a branch de teste está em 0.25 CU, mas o projeto de produção deve continuar
   com o limite que você definiu.
6. O cold start força a suspensão via API (`disabled=true`) e religa o compute.
   Isso consome alguns segundos de compute — é intencional e limitado.

## Pré-requisitos

- Node 22+ (o projeto usa Node 26) e `pnpm`.
- `NEON_API_KEY` e `NEON_PROJECT_ID` no `.env` (ou no ambiente) para as Etapas 4/5.
- Nenhuma ferramenta extra é obrigatória: branching, carga e PITR usam a API REST
  do Neon e Node. `pgbench` é opcional (`load/pgbench-transfer.sql`).

## Preparar a branch de teste

```powershell
# Cria/recria a branch qa-dev e grava db-qa/.env.qa (gitignored)
pnpm qa:branch

# Aplica o schema + seed na branch (DROP + CREATE do schema qa_wallet)
pnpm qa:setup
```

O arquivo `db-qa/.env.qa` contém `QA_DATABASE_URL` (pooled) e
`QA_DIRECT_DATABASE_URL` (direta). A suíte carrega esse arquivo automaticamente,
sem sobrescrever variáveis já exportadas. Para usar outra branch, defina
`QA_DATABASE_URL`/`QA_DIRECT_DATABASE_URL` no ambiente.

## Executar

```powershell
# Etapas individuais
pnpm qa:stage1
pnpm qa:stage2
pnpm qa:stage3
pnpm qa:stage4   # requer NEON_API_KEY + NEON_PROJECT_ID
pnpm qa:stage5   # requer NEON_API_KEY + NEON_PROJECT_ID (PITR)
pnpm qa:stage6

# Carga (Node; 20s, 50 workers por padrão)
pnpm qa:load

# Tudo em ordem (setup + 1,2,3 + 6). Inclua 4/5 com QA_NEON=1.
$env:QA_NEON="1"; pnpm qa:all

# Tudo + carga
$env:QA_NEON="1"; $env:QA_LOAD="1"; pnpm qa:all

# Auditoria de branches (só deve sobrar a main após a limpeza)
pnpm qa:branches
```

Cada etapa imprime `OK`/`FALHA` por verificação e termina com
`PASS/FAIL` no resumo. O processo sai com código `1` se qualquer verificação
falhar.

## Métricas de sucesso

| Verificação | Critério |
| --- | --- |
| Gasto duplo | exatamente **1** transferência `COMPLETED` e **49** `FAILED`; saldo final R$ 50,00; nunca negativo |
| Deadlock ingênuo | Postgres aborta uma sessão com SQLSTATE `40P01` |
| Locks ordenados | 20/20 transferências cruzadas concluídas, **0** deadlocks |
| Idempotência | 20 chamadas paralelas → 1 `transaction_id`, 2 partidas, débito único |
| Partições | plano de jan/2026 referencia **somente** `ledger_entries_2026_01` |
| RLS | tenant vê só a própria conta; `INSERT` cruzado falha com `42501`; sem tenant, 0 linhas |
| GIN | `Bitmap Index Scan` em `users_metadata_gin`; 52 usuários de risco alto |
| Branch | criada e excluída; main intacta; DROP SCHEMA só na branch |
| Conexões | **1.000/1.000** pooled; diretas reportadas (normalmente falham antes) |
| Cold start | primeira query pós-suspensão medida; quente medida em seguida |
| PITR | canário excluído volta na branch restaurada; marcador posterior **não** volta |
| ROLLBACK | saldo inalterado, 0 transações e 0 partidas órfãs após matar a sessão |
| Auditoria | `Σ créditos − Σ débitos − Σ saldos = 0` exato, 0 contas divergentes |

## Variáveis de ambiente

| Variável | Padrão | Uso |
| --- | --- | --- |
| `QA_DATABASE_URL` | — | connection string pooled da branch de teste (obrigatória para 1/2/3/5/6) |
| `QA_DIRECT_DATABASE_URL` | derivada | connection string direta (DDL, deadlock, rollback) |
| `NEON_API_KEY` / `NEON_PROJECT_ID` | — | Etapas 4/5 (branching, cold start, CU, PITR) |
| `NEON_ORG_ID` | — | opcional para o histórico de consumo |
| `QA_NEON_DB` / `QA_NEON_ROLE` | `neondb` / `neondb_owner` | database/role usados na API |
| `QA_TEST_BRANCH` | `test-stress-branch` | branch descartável da Etapa 4 |
| `QA_MAIN_BRANCH` | branch default | pai das branches de teste |
| `QA_CONNECTIONS` | `1000` | conexões simultâneas do teste pooled vs. direto |
| `QA_COLD_START` | ligado | `0` desliga a medição de cold start |
| `QA_PITR` | ligado | `0` desliga o PITR |
| `QA_PITR_WAIT_SECONDS` | `75` | espera mínima para a janela de PITR |
| `QA_LOAD_DURATION_SECONDS` | `20` | duração da carga |
| `QA_LOAD_CONCURRENCY` | `50` | workers da carga |
| `QA_REQUESTS` | `50` | débitos simultâneos da Etapa 2 |
| `QA_KEEP_BRANCH` | — | `1` mantém branches para inspeção |

## Limpeza

```powershell
pnpm qa:branch -- --delete   # exclui qa-dev e remove db-qa/.env.qa
pnpm qa:branches             # lista branches do projeto (auditoria de limpeza)
```

As Etapas 4 e 5 já limpam suas branches em `finally`. Se algo for interrompido,
rode `pnpm qa:stage4` novamente (ele remove a branch antiga homônima) ou exclua
pelo console do Neon.

## pgbench opcional

Com `pgbench` instalado, use um par de contas com saldo:

```powershell
pgbench -n -c 50 -j 4 -T 30 `
  -f db-qa/load/pgbench-transfer.sql `
  -D from_id=<uuid-origem> -D to_id=<uuid-destino> `
  "postgresql://.../neondb?sslmode=require"
```

O script chama `qa_wallet.fn_transfer` com chave idempotente única por execução.
