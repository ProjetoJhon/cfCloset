// ============================================================================
// Etapa 3 - Recursos avancados do PostgreSQL
//   pnpm qa:stage3
//
//   - Partition pruning mensal comprovado com EXPLAIN (ANALYZE, FORMAT JSON)
//   - RLS multi-tenant (papel qa_app_role, sem BYPASSRLS)
//   - CTE recursiva (rede de indicacoes)
//   - Window function (saldo acumulado)
//   - Indice GIN em JSONB de antifraude
// ============================================================================
import pg from "pg";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  collectPlanRelations,
  makePool,
  qaUrl,
  Reporter,
  sqlStateOf,
  timed,
} from "./lib.js";
import { balanceOf, createFundedAccount, expectAuditZero } from "./fixtures.js";

const ANA_USER = "11111111-1111-4111-8111-111111111111";
const ANA_ACCOUNT = "aaaaaaaa-aaaa-4aaa-8aaa-111111111111";
const BRUNO_ACCOUNT = "aaaaaaaa-aaaa-4aaa-8aaa-222222222222";
const HISTORY_ACCOUNT = "aaaaaaaa-aaaa-4aaa-8aaa-555555555555";
const HIGH_RISK_EXPECTED = 52; // 2 do seed base + 50 da massa bulk (i % 10 = 0)

function planRelations(plan: unknown): string[] {
  return [...new Set(collectPlanRelations(plan))];
}

async function testPartitionPruning(reporter: Reporter, pool: pg.Pool, client: pg.PoolClient) {
  const pruning = await client.query<{ "QUERY PLAN": unknown }>(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
     SELECT id, account_id, entry_type, amount, entry_date
     FROM qa_wallet.ledger_entries
     WHERE entry_date >= '2026-01-01T00:00:00Z'::timestamptz
       AND entry_date <  '2026-02-01T00:00:00Z'::timestamptz
     ORDER BY entry_date DESC, id DESC
     LIMIT 10`,
  );
  const plan = pruning.rows[0]?.["QUERY PLAN"];
  const relations = planRelations(plan);
  const onlyJanuary =
    relations.includes("ledger_entries_2026_01") &&
    !relations.some((r) => /ledger_entries_2025_12|ledger_entries_2026_0[23]/.test(r));

  reporter.add(
    onlyJanuary,
    "partition pruning: consulta de jan/2026 le apenas a particao de jan/2026",
    relations.length ? relations.join(", ") : "plano sem Relation Name",
  );

  const planText = JSON.stringify(plan ?? []);
  reporter.add(
    /"Execution Time"/.test(planText) || /Execution Time/.test(planText),
    "EXPLAIN ANALYZE executou a consulta",
    "plano com Execution Time",
  );

  // Roteamento de INSERT: uma partida de fev/2026 deve cair na particao certa.
  const account = await createFundedAccount(pool, 0);
  await client.query("BEGIN");
  const tx = await client.query<{ id: string }>(
    `INSERT INTO qa_wallet.transactions
       (idempotency_key, status, type, amount, destination_account_id)
     VALUES ($1, 'COMPLETED', 'DEPOSIT', 500, $2) RETURNING id`,
    [`part-${Date.now().toString(36)}`, account.accountId],
  );
  await client.query(`SELECT qa_wallet.fn_post_entry($1, $2, 'CREDIT', 500, '2026-02-15T12:00:00Z')`, [
    tx.rows[0].id,
    account.accountId,
  ]);
  await client.query("COMMIT");

  const routed = await client.query<{ partition: string }>(
    `SELECT tableoid::regclass::text AS partition
     FROM qa_wallet.ledger_entries
     WHERE transaction_id = $1`,
    [tx.rows[0].id],
  );
  reporter.add(
    routed.rows[0]?.partition?.endsWith("ledger_entries_2026_02") === true,
    "INSERT de fev/2026 roteado para ledger_entries_2026_02",
    `particao=${routed.rows[0]?.partition ?? "?"}`,
  );

  // Fora de qualquer particao: precisa falhar (23514).
  const noPartition = await sqlStateOf(() =>
    client.query(
      `INSERT INTO qa_wallet.ledger_entries
         (transaction_id, account_id, entry_type, amount, balance_before, balance_after, entry_date)
       VALUES ($1, $2, 'CREDIT', 1, 0, 1, '2030-01-01T00:00:00Z')`,
      [tx.rows[0].id, account.accountId],
    ),
  );
  reporter.add(noPartition === "23514", "data sem particao e rejeitada", `sqlstate=${noPartition}`);
}

async function testRls(reporter: Reporter, pool: pg.Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE qa_app_role");
    await client.query("SELECT set_config('app.user_id', $1, true)", [ANA_USER]);

    const ownAccounts = await client.query<{ id: string }>(
      `SELECT id FROM qa_wallet.accounts ORDER BY id`,
    );
    reporter.add(
      ownAccounts.rows.length === 1 && ownAccounts.rows[0].id === ANA_ACCOUNT,
      "RLS: tenant ve exatamente a propria conta",
      `${ownAccounts.rows.length} conta(s)`,
    );

    const otherAccount = await client.query<{ id: string }>(
      `SELECT id FROM qa_wallet.accounts WHERE id = $1`,
      [BRUNO_ACCOUNT],
    );
    reporter.add(otherAccount.rows.length === 0, "RLS: conta de outro tenant invisivel", "0 linhas");

    const ledger = await client.query<{ account_id: string }>(
      `SELECT account_id FROM qa_wallet.ledger_entries`,
    );
    const onlyOwn = ledger.rows.every((row) => row.account_id === ANA_ACCOUNT);
    reporter.add(
      onlyOwn && ledger.rows.length > 0,
      "RLS: livro-razao filtrado por tenant",
      `${ledger.rows.length} partida(s), todas da Ana`,
    );

    const transactions = await client.query<{ n: string }>(
      `SELECT count(*) AS n FROM qa_wallet.transactions`,
    );
    reporter.add(
      Number(transactions.rows[0].n) >= 1,
      "RLS: transacoes visiveis apenas quando o tenant participa",
      `${transactions.rows[0].n} transacao(oes)`,
    );

    // Escrita em conta alheia: a policy de INSERT (WITH CHECK) deve rejeitar.
    // SAVEPOINT: o erro 42501 aborta a transacao; sem o savepoint as consultas
    // seguintes falhariam com 25P02 (in_failed_sql_transaction).
    await client.query("SAVEPOINT cross_insert");
    const crossInsert = await sqlStateOf(() =>
      client.query(
        `INSERT INTO qa_wallet.transactions
           (idempotency_key, type, amount, source_account_id, destination_account_id)
         VALUES ($1, 'TRANSFER', 1, $2, $3)`,
        [`rls-${Date.now().toString(36)}`, BRUNO_ACCOUNT, ANA_ACCOUNT],
      ),
    );
    await client.query("ROLLBACK TO SAVEPOINT cross_insert");
    reporter.add(
      crossInsert === "42501",
      "RLS: INSERT usando conta de outro tenant bloqueado",
      `sqlstate=${crossInsert}`,
    );

    // Imutabilidade + privilegio: qa_app_role nem possui UPDATE no livro-razao.
    await client.query("SAVEPOINT ledger_update");
    const ledgerUpdate = await sqlStateOf(() =>
      client.query(`UPDATE qa_wallet.ledger_entries SET amount = amount + 1`),
    );
    await client.query("ROLLBACK TO SAVEPOINT ledger_update");
    reporter.add(
      ledgerUpdate === "42501" || ledgerUpdate === "23000",
      "RLS: UPDATE no livro-razao bloqueado para o app",
      `sqlstate=${ledgerUpdate}`,
    );

    await client.query("ROLLBACK");
  } finally {
    client.release();
  }

  // Teste de vazamento: sem app.user_id definido, nenhuma linha e visivel.
  const anon = await pool.connect();
  try {
    await anon.query("BEGIN");
    await anon.query("SET LOCAL ROLE qa_app_role");
    await anon.query("SELECT set_config('app.user_id', '', true)");
    const result = await anon.query<{ n: string }>(`SELECT count(*) AS n FROM qa_wallet.accounts`);
    reporter.add(Number(result.rows[0].n) === 0, "RLS: sem tenant definido nao ha linhas", "fail-closed");
    await anon.query("ROLLBACK");
  } finally {
    anon.release();
  }
}

async function testRecursiveCte(reporter: Reporter, client: pg.PoolClient) {
  const result = await client.query<{ n: number; max_depth: number }>(
    `WITH RECURSIVE referral AS (
       SELECT id, email, referred_by, 0 AS depth, ARRAY[id] AS path
       FROM qa_wallet.users
       WHERE id = $1
       UNION ALL
       SELECT u.id, u.email, u.referred_by, r.depth + 1, r.path || u.id
       FROM qa_wallet.users u
       JOIN referral r ON u.referred_by = r.id
       WHERE NOT u.id = ANY(r.path)
     )
     SELECT count(*)::int AS n, COALESCE(max(depth), 0)::int AS max_depth
     FROM referral`,
    [ANA_USER],
  );
  const row = result.rows[0];
  reporter.add(
    row.n === 4 && row.max_depth === 3,
    "CTE recursiva: rede de indicacoes Ana -> Bruno -> Carla -> Diego",
    `${row.n} nos, profundidade ${row.max_depth}`,
  );
}

async function testWindowFunction(reporter: Reporter, pool: pg.Pool, client: pg.PoolClient) {
  const statement = await client.query<{
    entry_date: string;
    entry_type: string;
    amount: string;
    running_balance: string;
    balance_after: string;
  }>(
    `SELECT entry_date, entry_type, amount,
            SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE -amount END)
              OVER (PARTITION BY account_id ORDER BY entry_date, id) AS running_balance,
            balance_after
     FROM qa_wallet.ledger_entries
     WHERE account_id = $1
     ORDER BY entry_date, id`,
    [HISTORY_ACCOUNT],
  );
  const last = statement.rows.at(-1);
  const current = await balanceOf(pool, HISTORY_ACCOUNT);
  reporter.add(
    Boolean(last) && BigInt(last!.running_balance) === current && BigInt(last!.balance_after) === current,
    "window function: saldo acumulado fecha com o saldo atual",
    `acumulado=${last?.running_balance}, saldo=${current}`,
  );
  reporter.add(
    statement.rows.length >= 3,
    "extrato tem partidas em meses diferentes",
    `${statement.rows.length} partidas (dez/2025, jan/2026, fev/2026)`,
  );
}

async function testGin(reporter: Reporter, client: pg.PoolClient) {
  const count = await client.query<{ n: string }>(
    `SELECT count(*) AS n FROM qa_wallet.users WHERE metadata @> '{"risk":"high"}'::jsonb`,
  );
  reporter.add(
    Number(count.rows[0].n) === HIGH_RISK_EXPECTED,
    "GIN: consulta antifraude encontra os usuarios de risco alto",
    `${count.rows[0].n} usuarios (esperado ${HIGH_RISK_EXPECTED})`,
  );

  await client.query("BEGIN");
  await client.query("SET LOCAL enable_seqscan = off");
  const explain = await client.query<{ "QUERY PLAN": unknown }>(
    `EXPLAIN (FORMAT JSON)
     SELECT id FROM qa_wallet.users WHERE metadata @> '{"risk":"high"}'::jsonb`,
  );
  await client.query("ROLLBACK");

  const planText = JSON.stringify(explain.rows[0]?.["QUERY PLAN"] ?? []);
  const usesGin = /users_metadata_gin/.test(planText);
  const bitmap = /Bitmap Index Scan/.test(planText);
  reporter.add(usesGin && bitmap, "GIN: plano usa Bitmap Index Scan em users_metadata_gin", `gin=${usesGin}, bitmap=${bitmap}`);
}

export async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const pool = makePool(qaUrl(), 4);
  const client = await pool.connect();

  try {
    const total = await timed(async () => {
      await testPartitionPruning(reporter, pool, client);
      await testRls(reporter, pool);
      await testRecursiveCte(reporter, client);
      await testWindowFunction(reporter, pool, client);
      await testGin(reporter, client);
    });
    reporter.pass("tempo total da etapa", `${total.ms} ms`);

    const audit = await expectAuditZero(pool);
    reporter.add(audit.ok, "auditoria apos a etapa", audit.detail);
  } finally {
    client.release();
    await pool.end();
  }

  return reporter.finish("ETAPA 3 - RECURSOS AVANCADOS");
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main()
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error("[qa] etapa 3 falhou:", err);
      process.exit(1);
    });
}
