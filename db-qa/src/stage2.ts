// ============================================================================
// Etapa 2 - ACID, concorrencia e race conditions
//   pnpm qa:stage2
//
// Cenario 1: 50 debitos simultaneos de R$ 100 em conta com R$ 150.
// Cenario 2: deadlock A->B / B->A e retry com locks ordenados.
// Cenario 3: mesma idempotency_key em 20 requisicoes paralelas.
// ============================================================================
import pg from "pg";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  makePool,
  p95,
  qaUrl,
  Reporter,
  sleep,
  timed,
} from "./lib.js";
import {
  balanceOf,
  createFundedAccount,
  expectAuditZero,
  ledgerCount,
  transfer,
  type TransferRow,
} from "./fixtures.js";

const REQUESTS = Number(process.env.QA_REQUESTS ?? 50);
const AMOUNT = 10_000; // R$ 100,00 em centavos
const INITIAL = 15_000; // R$ 150,00

interface Outcome {
  status: string;
  ms: number;
  code?: string;
  detail?: string;
}

let loggedDeadlock = false;
function deadlockDetail(err: unknown): string | undefined {
  const detail = (err as { detail?: string }).detail;
  if (!loggedDeadlock && detail) {
    loggedDeadlock = true;
    console.error("[qa][debug 40P01]", detail);
  }
  return detail;
}

async function runDoubleSpend(reporter: Reporter, pool: pg.Pool) {
  const source = await createFundedAccount(pool, INITIAL);
  const destination = await createFundedAccount(pool, 0);
  const prefix = `ds-${Date.now().toString(36)}`;

  const started = performance.now();
  const outcomes = await Promise.all(
    Array.from({ length: REQUESTS }, async (_, i): Promise<Outcome> => {
      const t0 = performance.now();
      try {
        const row = await transfer(pool, `${prefix}-${i}`, source.accountId, destination.accountId, AMOUNT);
        return { status: row.status, ms: performance.now() - t0 };
      } catch (err) {
        const code = (err as { code?: string }).code ?? "?";
        return {
          status: `ERROR:${code}`,
          ms: performance.now() - t0,
          code,
          detail: code === "40P01" ? deadlockDetail(err) : undefined,
        };
      }
    }),
  );
  const totalMs = Math.round(performance.now() - started);

  const completed = outcomes.filter((o) => o.status === "COMPLETED").length;
  const failed = outcomes.filter((o) => o.status === "FAILED").length;
  const errors = outcomes.filter((o) => o.status.startsWith("ERROR")).length;
  const errorCodes = new Map<string, number>();
  for (const outcome of outcomes) {
    if (outcome.code) errorCodes.set(outcome.code, (errorCodes.get(outcome.code) ?? 0) + 1);
  }

  const sourceBalance = await balanceOf(pool, source.accountId);
  const destinationBalance = await balanceOf(pool, destination.accountId);

  reporter.add(completed === 1, "gasto duplo: apenas 1 aprovada", `${completed} aprovadas`);
  reporter.add(failed === REQUESTS - 1, `gasto duplo: ${REQUESTS - 1} recusadas`, `${failed} recusadas`);
  reporter.add(
    errors === 0,
    "gasto duplo: sem erros inesperados",
    `${errors} erros${errorCodes.size ? ` (${[...errorCodes].map(([c, n]) => `${c}=${n}`).join(", ")})` : ""}`,
  );
  reporter.add(sourceBalance === 5_000n, "saldo final da origem = R$ 50,00", `saldo=${sourceBalance}`);
  reporter.add(destinationBalance === 10_000n, "destino recebeu exatamente R$ 100,00", `saldo=${destinationBalance}`);
  reporter.add(sourceBalance >= 0n, "saldo nunca ficou negativo", "CHECK + lock de linha");

  reporter.pass("gasto duplo: latencia total", `${totalMs} ms (${REQUESTS} requisicoes)`);
  reporter.pass("gasto duplo: p95 por requisicao", `${Math.round(p95(outcomes.map((o) => o.ms)))} ms`);
}

async function runDeadlock(reporter: Reporter, pool: pg.Pool) {
  const a = await createFundedAccount(pool, 100_000);
  const b = await createFundedAccount(pool, 100_000);
  const options = { connectionString: qaUrl(), application_name: "qa-deadlock" };

  // --- Cenario ingenuo: trava origem e depois destino (gera ciclo) ---------
  const c1 = new pg.Client(options);
  const c2 = new pg.Client(options);
  await c1.connect();
  await c2.connect();

  let victim: string | null = null;
  try {
    await c1.query("BEGIN");
    await c1.query("SELECT 1 FROM qa_wallet.accounts WHERE id = $1 FOR UPDATE", [a.accountId]);
    await c2.query("BEGIN");
    await c2.query("SELECT 1 FROM qa_wallet.accounts WHERE id = $1 FOR UPDATE", [b.accountId]);

    const first = c1
      .query("SELECT 1 FROM qa_wallet.accounts WHERE id = $1 FOR UPDATE", [b.accountId])
      .then(() => null)
      .catch((err: { code?: string }) => err.code ?? "UNKNOWN");

    await sleep(200);

    const second = c2
      .query("SELECT 1 FROM qa_wallet.accounts WHERE id = $1 FOR UPDATE", [a.accountId])
      .then(() => null)
      .catch((err: { code?: string }) => err.code ?? "UNKNOWN");

    const codes = await Promise.all([first, second]);
    victim = codes.find((code) => code === "40P01") ?? null;
    reporter.add(
      victim === "40P01",
      "deadlock detectado pelo Postgres (40P01)",
      `codigos=${codes.map((c) => c ?? "OK").join(",")}`,
    );
  } finally {
    await c1.query("ROLLBACK").catch(() => undefined);
    await c2.query("ROLLBACK").catch(() => undefined);
    await c1.end().catch(() => undefined);
    await c2.end().catch(() => undefined);
  }

  // --- Ordenacao de locks: nenhum deadlock em 20 transferencias cruzadas ---
  const prefix = `ord-${Date.now().toString(36)}`;
  const results = await Promise.all(
    Array.from({ length: 20 }, async (_, i) => {
      const from = i % 2 === 0 ? a.accountId : b.accountId;
      const to = i % 2 === 0 ? b.accountId : a.accountId;
      try {
        const row = await transfer(pool, `${prefix}-${i}`, from, to, 100);
        return row.status;
      } catch (err) {
        return `ERROR:${(err as { code?: string }).code ?? "?"}`;
      }
    }),
  );
  const completed = results.filter((s) => s === "COMPLETED").length;
  const deadlocks = results.filter((s) => s === "ERROR:40P01").length;
  reporter.add(completed === 20, "locks ordenados: 20/20 transferencias concluidas", `${completed} concluidas`);
  reporter.add(deadlocks === 0, "locks ordenados: zero deadlocks", `${deadlocks} deadlocks`);

  const balanceA = await balanceOf(pool, a.accountId);
  const balanceB = await balanceOf(pool, b.accountId);
  reporter.add(
    balanceA + balanceB === 200_000n,
    "transferencias cruzadas preservam a soma dos saldos",
    `${balanceA} + ${balanceB} = ${balanceA + balanceB}`,
  );
}

async function runIdempotency(reporter: Reporter, pool: pg.Pool) {
  const source = await createFundedAccount(pool, 100_000);
  const destination = await createFundedAccount(pool, 0);
  const key = `idem-${Date.now().toString(36)}`;

  const responses = await Promise.all(
    Array.from({ length: 20 }, async (_, i) => {
      const t0 = performance.now();
      const row: TransferRow = await transfer(pool, key, source.accountId, destination.accountId, 1_000);
      return { row, ms: performance.now() - t0, i };
    }),
  );

  const ids = new Set(responses.map((r) => r.row.tx_id));
  const statuses = new Set(responses.map((r) => r.row.status));
  const already = responses.filter((r) => r.row.already_processed).length;
  const entries = await ledgerCount(pool, responses[0].row.tx_id);
  const sourceBalance = await balanceOf(pool, source.accountId);

  reporter.add(ids.size === 1, "idempotencia: um unico transaction_id", `${ids.size} id(s)`);
  reporter.add(statuses.size === 1 && statuses.has("COMPLETED"), "idempotencia: mesmo status", [...statuses].join(","));
  reporter.add(entries === 2, "idempotencia: exatamente 2 partidas", `${entries} partidas`);
  reporter.add(sourceBalance === 99_000n, "idempotencia: debitou apenas uma vez", `saldo=${sourceBalance}`);
  reporter.pass("idempotencia: respostas ja processadas", `${already}/20`);
  reporter.pass("idempotencia: p95", `${Math.round(p95(responses.map((r) => r.ms)))} ms`);

  // Reuso da mesma chave com payload diferente deve falhar (22000).
  let mismatchCode = "NONE";
  try {
    await transfer(pool, key, source.accountId, destination.accountId, 2_000);
  } catch (err) {
    mismatchCode = (err as { code?: string }).code ?? "UNKNOWN";
  }
  reporter.add(mismatchCode === "22000", "idempotencia: payload divergente rejeitado", `sqlstate=${mismatchCode}`);
}

export async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const pool = makePool(qaUrl(), Number(process.env.QA_POOL_MAX ?? 25));

  try {
    const started = await timed(async () => {
      await runDoubleSpend(reporter, pool);
      await runDeadlock(reporter, pool);
      await runIdempotency(reporter, pool);
    });
    reporter.pass("tempo total da etapa", `${started.ms} ms`);

    const audit = await expectAuditZero(pool);
    reporter.add(audit.ok, "auditoria apos a etapa", audit.detail);
  } finally {
    await pool.end();
  }

  return reporter.finish("ETAPA 2 - ACID E CONCORRENCIA");
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main()
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error("[qa] etapa 2 falhou:", err);
      process.exit(1);
    });
}
