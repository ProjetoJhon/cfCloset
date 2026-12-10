// ============================================================================
// Etapa 1/3 - Prepara o schema isolado qa_wallet.
//   pnpm qa:setup              -> recria do zero (DROP SCHEMA ... CASCADE)
//   pnpm qa:setup -- --keep    -> aplica sem dropar (uso avancado)
// ============================================================================
import { fileURLToPath } from "node:url";
import path from "node:path";
import { brl, makePool, qaDirectUrl, Reporter, runSqlFile } from "./lib.js";

const SQL_SCHEMA = ["01_schema.sql", "02_functions.sql", "03_partitions.sql"];
const SQL_AFTER_PARTITIONS = ["04_seed.sql", "05_rls.sql", "06_audit.sql"];

function monthsToCreate(now = new Date()): string[] {
  const months = new Set<string>(["2025-12-01", "2026-01-01", "2026-02-01", "2026-03-01"]);
  for (const delta of [-1, 0, 1]) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + delta, 1));
    months.add(d.toISOString().slice(0, 10));
  }
  return [...months].sort();
}

export interface SetupSummary {
  users: number;
  accounts: number;
  transactions: number;
  ledgerEntries: number;
  partitions: string[];
  balance: bigint;
}

export async function setupSchema(connectionString: string, reset = true): Promise<SetupSummary> {
  const pool = makePool(connectionString, 2);
  try {
    if (reset) {
      await pool.query("DROP SCHEMA IF EXISTS qa_wallet CASCADE");
    }

    for (const file of SQL_SCHEMA) {
      await runSqlFile(pool, file);
    }

    for (const month of monthsToCreate()) {
      await pool.query(`SELECT qa_wallet.ensure_month_partition($1::date)`, [month]);
    }

    for (const file of SQL_AFTER_PARTITIONS) {
      await runSqlFile(pool, file);
    }

    await pool.query(`ANALYZE qa_wallet.users`);
    await pool.query(`ANALYZE qa_wallet.accounts`);
    await pool.query(`ANALYZE qa_wallet.transactions`);
    await pool.query(`ANALYZE qa_wallet.ledger_entries`);

    const counts = await pool.query<{
      users: string;
      accounts: string;
      transactions: string;
      ledger_entries: string;
      total_balance: string;
    }>(
      `SELECT
         (SELECT count(*) FROM qa_wallet.users)          AS users,
         (SELECT count(*) FROM qa_wallet.accounts)       AS accounts,
         (SELECT count(*) FROM qa_wallet.transactions)   AS transactions,
         (SELECT count(*) FROM qa_wallet.ledger_entries) AS ledger_entries,
         (SELECT COALESCE(SUM(balance), 0) FROM qa_wallet.accounts) AS total_balance`,
    );

    const partitions = await pool.query<{ child: string }>(
      `SELECT c.relname AS child
       FROM pg_inherits i
       JOIN pg_class c ON c.oid = i.inhrelid
       WHERE i.inhparent = 'qa_wallet.ledger_entries'::regclass
       ORDER BY c.relname`,
    );

    const row = counts.rows[0];
    return {
      users: Number(row.users),
      accounts: Number(row.accounts),
      transactions: Number(row.transactions),
      ledgerEntries: Number(row.ledger_entries),
      partitions: partitions.rows.map((r) => r.child),
      balance: BigInt(row.total_balance),
    };
  } finally {
    await pool.end();
  }
}

export async function main(): Promise<boolean> {
  const reset = !process.argv.includes("--keep");
  const reporter = new Reporter();
  console.log(`[qa] preparando schema ${reset ? "(DROP + CREATE)" : "(keep)"} ...`);
  const started = performance.now();
  const summary = await setupSchema(qaDirectUrl(), reset);
  const ms = Math.round(performance.now() - started);

  reporter.pass("schema qa_wallet criado e seed aplicado", `${ms} ms`);
  reporter.pass("usuarios", String(summary.users));
  reporter.pass("contas", String(summary.accounts));
  reporter.pass("transacoes", String(summary.transactions));
  reporter.pass("partidas no livro-razao", String(summary.ledgerEntries));
  reporter.pass("particoes mensais", summary.partitions.join(", "));
  reporter.pass("saldo total (livro-razao)", brl(summary.balance));
  return reporter.finish("SETUP");
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main()
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error("[qa] setup falhou:", err);
      process.exit(1);
    });
}
