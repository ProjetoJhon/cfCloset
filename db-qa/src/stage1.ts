// ============================================================================
// Etapa 1 - DDL, constraints, imutabilidade e indices
//   pnpm qa:stage1
// ============================================================================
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

const ANA_ACCOUNT = "aaaaaaaa-aaaa-4aaa-8aaa-111111111111";
const BRUNO_ACCOUNT = "aaaaaaaa-aaaa-4aaa-8aaa-222222222222";
const BRUNO_CREDIT_LIMIT = 5000;

export async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const pool = makePool(qaUrl(), 2);
  const client = await pool.connect();

  try {
    // 1. Tabelas e particionamento -----------------------------------------
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'qa_wallet' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const names = new Set(tables.rows.map((r) => r.table_name));
    const required = ["users", "accounts", "transactions", "ledger_entries"];
    const missing = required.filter((t) => !names.has(t));
    reporter.add(
      missing.length === 0,
      "tabelas principais existem",
      missing.length ? `faltando: ${missing.join(", ")}` : required.join(", "),
    );

    const relkind = await client.query<{ relkind: string }>(
      `SELECT relkind FROM pg_class WHERE oid = 'qa_wallet.ledger_entries'::regclass`,
    );
    reporter.add(
      relkind.rows[0]?.relkind === "p",
      "ledger_entries particionada (relkind=p)",
      `relkind=${relkind.rows[0]?.relkind ?? "?"}`,
    );

    // 2. Constraints --------------------------------------------------------
    const constraints = await client.query<{ conname: string }>(
      `SELECT conname FROM pg_constraint
       WHERE conrelid IN (
         'qa_wallet.accounts'::regclass,
         'qa_wallet.transactions'::regclass,
         'qa_wallet.ledger_entries'::regclass
       )`,
    );
    const constraintNames = new Set(constraints.rows.map((r) => r.conname));
    const expectedConstraints = [
      "accounts_balance_within_limit",
      "accounts_credit_limit_nonneg",
      "transactions_idempotency_unique",
      "transactions_status_valid",
      "ledger_entries_math",
      "ledger_entry_type_valid",
    ];
    const missingConstraints = expectedConstraints.filter((c) => !constraintNames.has(c));
    reporter.add(
      missingConstraints.length === 0,
      "CHECK/UNIQUE esperadas",
      missingConstraints.length ? `faltando: ${missingConstraints.join(", ")}` : expectedConstraints.length + " constraints",
    );

    // 3. Imutabilidade do livro-razao ---------------------------------------
    const entry = await client.query<{ id: string; entry_date: string }>(
      `SELECT id, entry_date FROM qa_wallet.ledger_entries ORDER BY entry_date LIMIT 1`,
    );
    const ledgerRow = entry.rows[0];

    const updateState = await sqlStateOf(() =>
      client.query(`UPDATE qa_wallet.ledger_entries SET amount = amount + 1 WHERE id = $1`, [
        ledgerRow.id,
      ]),
    );
    reporter.add(updateState === "23000", "UPDATE no livro-razao bloqueado", `sqlstate=${updateState}`);

    const deleteState = await sqlStateOf(() =>
      client.query(`DELETE FROM qa_wallet.ledger_entries WHERE id = $1`, [ledgerRow.id]),
    );
    reporter.add(deleteState === "23000", "DELETE no livro-razao bloqueado", `sqlstate=${deleteState}`);

    const stillThere = await client.query<{ n: string }>(
      `SELECT count(*) AS n FROM qa_wallet.ledger_entries WHERE id = $1`,
      [ledgerRow.id],
    );
    reporter.add(Number(stillThere.rows[0].n) === 1, "partida original preservada", "sem alteracao apos tentativas");

    // 4. Limite de credito e saldo ------------------------------------------
    await client.query("BEGIN");
    const negativeBeyondLimit = await sqlStateOf(() =>
      client.query(`UPDATE qa_wallet.accounts SET balance = $1 WHERE id = $2`, [
        -(BRUNO_CREDIT_LIMIT + 1),
        BRUNO_ACCOUNT,
      ]),
    );
    await client.query("ROLLBACK");
    reporter.add(
      negativeBeyondLimit === "23514",
      "saldo negativo acima do limite bloqueado",
      `sqlstate=${negativeBeyondLimit}`,
    );

    await client.query("BEGIN");
    const negativeWithinLimit = await sqlStateOf(() =>
      client.query(`UPDATE qa_wallet.accounts SET balance = $1 WHERE id = $2`, [
        -BRUNO_CREDIT_LIMIT,
        BRUNO_ACCOUNT,
      ]),
    );
    await client.query("ROLLBACK");
    reporter.add(
      negativeWithinLimit === null,
      "saldo negativo DENTRO do limite permitido",
      `limite=${BRUNO_CREDIT_LIMIT} centavos`,
    );

    // 5. Idempotencia e FK ---------------------------------------------------
    const duplicateKey = await sqlStateOf(() =>
      client.query(
        `INSERT INTO qa_wallet.transactions (idempotency_key, type, amount, destination_account_id)
         VALUES ('seed-open-ana', 'DEPOSIT', 1, $1)`,
        [ANA_ACCOUNT],
      ),
    );
    reporter.add(duplicateKey === "23505", "idempotency_key unica", `sqlstate=${duplicateKey}`);

    const fkState = await sqlStateOf(() =>
      client.query(
        `INSERT INTO qa_wallet.accounts (user_id) VALUES ('99999999-9999-4999-8999-999999999999')`,
      ),
    );
    reporter.add(fkState === "23503", "FK de account -> user aplicada", `sqlstate=${fkState}`);

    // 6. Controle de versao otimista ----------------------------------------
    await client.query("BEGIN");
    const beforeVersion = await client.query<{ version: string }>(
      `SELECT version FROM qa_wallet.accounts WHERE id = $1`,
      [ANA_ACCOUNT],
    );
    await client.query(`UPDATE qa_wallet.accounts SET balance = balance WHERE id = $1`, [ANA_ACCOUNT]);
    const afterVersion = await client.query<{ version: string }>(
      `SELECT version FROM qa_wallet.accounts WHERE id = $1`,
      [ANA_ACCOUNT],
    );
    await client.query("ROLLBACK");
    const incremented = BigInt(afterVersion.rows[0].version) === BigInt(beforeVersion.rows[0].version) + 1n;
    reporter.add(incremented, "trigger incrementa version", `${beforeVersion.rows[0].version} -> ${afterVersion.rows[0].version}`);

    // 7. Indices -------------------------------------------------------------
    const indexes = await client.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'qa_wallet' AND tablename = 'ledger_entries'`,
    );
    const indexNames = new Set(indexes.rows.map((r) => r.indexname));
    reporter.add(
      indexNames.has("ledger_account_statement_idx"),
      "indice composto de extrato existe",
      "ledger_account_statement_idx (account_id, entry_date DESC, id DESC)",
    );
    reporter.add(
      indexNames.has("ledger_entry_date_brin"),
      "indice BRIN de entry_date existe",
      "ledger_entry_date_brin",
    );

    await client.query("BEGIN");
    await client.query("SET LOCAL enable_seqscan = off");
    const explain = await client.query<{ "QUERY PLAN": unknown }>(
      `EXPLAIN (FORMAT JSON)
       SELECT id, entry_date FROM qa_wallet.ledger_entries
       WHERE account_id = '${ANA_ACCOUNT}'
         AND entry_date >= '2026-01-01T00:00:00Z'::timestamptz
         AND entry_date <  '2026-02-01T00:00:00Z'::timestamptz
       ORDER BY entry_date DESC, id DESC
       LIMIT 10`,
    );
    await client.query("ROLLBACK");
    const planText = JSON.stringify(explain.rows[0]?.["QUERY PLAN"] ?? []);
    const usedIndex = /Index (Only )?Scan|Bitmap Index Scan/.test(planText);
    const relations = collectPlanRelations(explain.rows[0]?.["QUERY PLAN"]);
    reporter.add(
      usedIndex,
      "consulta de extrato usa indice",
      relations.length ? `relacoes: ${[...new Set(relations)].join(", ")}` : "index scan",
    );

    // 8. Tempo de uma consulta simples --------------------------------------
    const health = await timed(() => pool.query("SELECT 1"));
    reporter.pass("conexao com o pool", `${health.ms} ms`);
  } finally {
    client.release();
    await pool.end();
  }

  return reporter.finish("ETAPA 1 - DDL E INTEGRIDADE");
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main()
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error("[qa] etapa 1 falhou:", err);
      process.exit(1);
    });
}
