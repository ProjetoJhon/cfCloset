# CF Closet

> Seu estilo, sua essência.

Loja virtual de moda feminina — roupas e calçados — com catálogo, busca, carrinho,
checkout e painel administrativo para produtos, pedidos e usuários. O conteúdo da
marca (posicionamento, categorias e fotos do catálogo) segue o perfil oficial.

- Instagram: [@use.cfcloset_](https://www.instagram.com/use.cfcloset_)
- Threads: [@use.cfcloset_](https://www.threads.com/@use.cfcloset_)
- Posicionamento: **Vista-se de poder e elegância. Moda que valoriza você.**
- Pedidos também pelo Direct ou WhatsApp.

## Stack

- **Frontend:** React 19 + Vite + Tailwind CSS v4 + shadcn/ui + wouter
- **API:** tRPC + superjson + zod sobre Hono
- **Banco:** PostgreSQL com Drizzle ORM
- **Autenticação:** sessão em cookie com jose + bcryptjs
- **Testes:** Vitest

## Estrutura

```
client/src/pages,components   Interface da loja e do painel admin
client/src/App.tsx            Rotas (wouter)
server/routers.ts             Procedimentos tRPC
server/db.ts                  Consultas Drizzle
server/services/              Integrações externas (ex.: pagamentos)
drizzle/schema.ts             Tabelas do banco
drizzle/migrations/           Migrations versionadas
shared/                       Constantes e tipos compartilhados
```

## Como rodar

Pré-requisitos: Node.js 20.19+ e pnpm.

```bash
pnpm install
cp .env.example .env   # se existir; caso contrário, crie o .env
pnpm dev
```

O `.env` precisa das variáveis de plataforma:

| Variável | Descrição |
| --- | --- |
| `DATABASE_URL` | String de conexão do PostgreSQL |
| `JWT_SECRET` | Opcional: segredo que assina a sessão. Sem ele, um valor aleatório é gerado uma vez e guardado na tabela `app_secrets` |
| `AUTH_PROVIDER` | `local` (contas com e-mail/senha) ou `none` |
| `DB_DRIVER` | `tcp` (padrão) ou `http` (Neon serverless) |
| `PORT` / `API_PORT` | Portas do Vite (3000) e da API (3001) |

Scripts:

```bash
pnpm dev          # Vite + API em modo desenvolvimento
pnpm build        # build do cliente e do servidor
pnpm start        # roda o build de produção
pnpm test         # Vitest
pnpm typecheck    # tsc --noEmit
pnpm db:generate  # gera migration a partir do schema
pnpm db:migrate   # aplica migrations
pnpm master:create "Nome completo" email@exemplo.com "senha"  # cria/atualiza a conta master
pnpm check:profile  # testa cadastro, perfil, senha e cartões pela API real
pnpm check:products # testa criar/editar/excluir em lote e as permissões de admin/master
pnpm check:db       # conexão, schema, integridade e CRUD direto no Postgres
```

Conta master: `pnpm master:create` é idempotente. Sem `MASTER_EMAIL` /
`MASTER_PASSWORD`, a loja recém-publicada também promove automaticamente a
**única** conta existente a master no primeiro cadastro/login — assim o dono não
fica trancado fora do painel.

Diagnóstico (com o banco e a API no ar):

```bash
pnpm exec tsx scripts/db-check.ts        # conexão, schema, integridade e CRUD via app db
pnpm exec tsx scripts/api-crud-check.ts  # CRUD de produto pela API real (login master)
```

Os dois scripts limpam os registros de teste ao final e saem com código 0
quando todas as verificações passam.

## Papéis de acesso

- `user` — cliente da loja
- `admin` — visão geral, pedidos, estatísticas e **gestão do catálogo** (criar, editar, excluir e seleção em lote)
- `master` — tudo o que o admin faz, mais **alterar o papel de outras contas**

A página `/admin/produtos` é liberada para admin e master. Ela lista todo o catálogo e
permite incluir novos itens, abrir qualquer produto para edição (nome, preço,
estoque, imagens, selos…), excluir um item ou marcar vários e excluir em lote.

## Deploy

O projeto inclui `Dockerfile` e `.dockerignore` para rodar o build de produção em
um único processo Hono, que serve a SPA e a API na mesma origem.

### Vercel + banco gerenciado

A Vercel serve a SPA como estático e a API pela função `api/handler.ts`. O banco
local (PGlite) **não** é acessível de lá: configure um PostgreSQL gerenciado
(Neon, Vercel Postgres/Supabase) nas Environment Variables do projeto:

| Variável | Obrigatória | Observação |
| --- | --- | --- |
| `DATABASE_URL` | sim* | *Aceita também `POSTGRES_URL` (nome usado pela Vercel Postgres/Neon). |
| `JWT_SECRET` | não | Se ausente, o app gera e guarda o segredo em `app_secrets` no primeiro uso (o `/api/health` mostra `sessionSecret: "database"`). Definir no painel é recomendado para ambientes com várias instâncias. |
| `DB_DRIVER` | não | `http` para Neon; em branco detecta `*.neon.tech` automaticamente. |
| `DIRECT_DATABASE_URL` | não | No Neon, a URL **direta** (sem `-pooler`), usada pelas migrations e pelo `check:db`. Sem ela, usa `DATABASE_URL`. |
| `APP_URL` | recomendada | Ex.: `https://cf-closet.vercel.app`; usada nos retornos do checkout. |
| `MASTER_EMAIL` / `MASTER_PASSWORD` | não | Criam/sincronizam a conta master no boot. |
| `MASTER_NAME` | não | Nome exibido da conta master; sem ele, a conta nova nasce como "Master" e a existente mantém o nome. |
| `MERCADOPAGO_*` / `STRIPE_*` | não | Sem elas o checkout mostra “Pagamento não configurado”. |

O `buildCommand` do `vercel.json` aplica as migrations (`pnpm db:migrate`) e
popula o catálogo na primeira publicação (`tsx scripts/seed.ts --if-empty`) antes
de gerar a SPA. Deploys seguintes não sobrescrevem preço/estoque editados no
painel — o seed só roda com a tabela `products` vazia.

Para rodar manualmente contra o banco de produção:

```bash
DATABASE_URL="postgresql://.../db" pnpm db:migrate
DATABASE_URL="postgresql://.../db" pnpm exec tsx scripts/seed.ts --if-empty
DATABASE_URL="postgresql://.../db" pnpm master:create "jonatha lima" trabalhojonatha@hotmail.com "sua-senha"
```

### Perfil do cliente

Cada conta tem uma página `/minha-conta` com dados pessoais, endereço de
entrega (usado para preencher o checkout), troca de senha, cartões de referência
e histórico de pedidos. Os cartões guardam apenas bandeira, apelido e os quatro
últimos dígitos — **número completo e CVV nunca são armazenados**; o pagamento
continua acontecendo no checkout hospedado do provedor.

Verificação: `GET /api/health` informa, sem derrubar a função, quais variáveis
estão ausentes, o driver em uso, as tabelas do schema, a contagem de produtos e
o commit publicado. `GET /api/health/db` faz um `select 1` pelo app principal.

---

© CF Closet. Todos os direitos reservados.
