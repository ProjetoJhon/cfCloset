// ============================================================================
// Carga (Etapa 4/6) - gerador de carga em Node
//   pnpm qa:load
//
// Alternativa executavel ao k6/pgbench quando eles nao estao instalados.
// Mede TPS, p50/p95/p99, erros e, no final, exige auditoria zerada.
// Scripts pgbench equivalentes ficam em db-qa/load/.
//
// Variaveis:
//   QA_LOAD_DURATION_SECONDS (default 20)
//   QA_LOAD_CONCURRENCY      (default 50)
//   QA_LOAD_PAIRS            (default 10 pares de contas)
//   QA_LOAD_AMOUNT           (default 100 centavos por transferencia)
// ============================================================================
import { fileURLToPath } from "node:url";
import path from "node:path";
import { avg, brl, makePool, percentile, qaUrl, Reporter } from "./lib.js";
import { audit, createFundedAccount, transfer } from "./fixtures.js";

const DURATION_SECONDS = Math.max(1, Number(process.env.QA_LOAD_DURATION_SECONDS ?? 20));
const CONCURRENCY = Math.max(1, Number(process.env.QA_LOAD_CONCURRENCY ?? 50));
const PAIRS = Math.max(1, Number(process.env.QA_LOAD_PAIRS ?? 10));
const AMOUNT = Math.max(1, Number(process.env.QA_LOAD_AMOUNT ?? 100));
const INITIAL_PER_ACCOUNT = 1_000_000; // R$ 10.000,00 por conta

interface Sample {
  ms: number;
  status: string;
}

export async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const pool = makePool(qaUrl(), Math.min(100, CONCURRENCY + 5));

  try {
    console.log(`[qa] preparando ${PAIRS} par(es) de contas ...`);
    const pairs: Array<{ from: string; to: string }> = [];
    for (let i = 0; i < PAIRS; i += 1) {
      const from = await createFundedAccount(pool, INITIAL_PER_ACCOUNT);
      const to = await createFundedAccount(pool, INITIAL_PER_ACCOUNT);
      pairs.push({ from: from.accountId, to: to.accountId });
    }

    const run = `load-${Date.now().toString(36)}`;
    const before = await audit(pool);
    const samples: Sample[] = [];
    const started = Date.now();
    const deadline = started + DURATION_SECONDS * 1000;

    console.log(
      `[qa] carga: ${CONCURRENCY} workers por ${DURATION_SECONDS}s, ${AMOUNT} centavos/transferencia ...`,
    );

    await Promise.all(
      Array.from({ length: CONCURRENCY }, async (_, worker) => {
        let iteration = 0;
        while (Date.now() < deadline) {
          const pair = pairs[(worker + iteration) % pairs.length];
          const from = iteration % 2 === 0 ? pair.from : pair.to;
          const to = iteration % 2 === 0 ? pair.to : pair.from;
          const key = `${run}-w${worker}-${iteration}`;
          const t0 = performance.now();
          try {
            const result = await transfer(pool, key, from, to, AMOUNT);
            samples.push({ ms: performance.now() - t0, status: result.status });
          } catch (err) {
            samples.push({
              ms: performance.now() - t0,
              status: `ERROR:${(err as { code?: string }).code ?? "UNKNOWN"}`,
            });
          }
          iteration += 1;
        }
      }),
    );

    const elapsedMs = Date.now() - started;
    const durationSeconds = elapsedMs / 1000;
    const completed = samples.filter((s) => s.status === "COMPLETED").length;
    const failed = samples.filter((s) => s.status === "FAILED").length;
    const errors = samples.filter((s) => s.status.startsWith("ERROR"));
    const latencies = samples.map((s) => s.ms).filter((ms) => Number.isFinite(ms));
    const tps = samples.length / durationSeconds;

    console.log("");
    console.log(`  CARGA: ${samples.length} transferencias em ${durationSeconds.toFixed(1)}s`);
    console.log(`  TPS .............. ${tps.toFixed(1)}`);
    console.log(`  concluidas ....... ${completed}`);
    console.log(`  recusadas ........ ${failed}`);
    console.log(`  erros ............ ${errors.length}`);
    console.log(`  latencia avg ..... ${Math.round(avg(latencies))} ms`);
    console.log(`  latencia p50 ..... ${Math.round(percentile(latencies, 0.5))} ms`);
    console.log(`  latencia p95 ..... ${Math.round(percentile(latencies, 0.95))} ms`);
    console.log(`  latencia p99 ..... ${Math.round(percentile(latencies, 0.99))} ms`);
    console.log("");

    reporter.add(errors.length === 0, "carga sem erros de banco", `${errors.length} erro(s)`);
    reporter.add(failed === 0, "carga sem recusas por saldo", `${failed} recusada(s)`);
    reporter.add(completed === samples.length, "todas as transferencias concluidas", `${completed}/${samples.length}`);
    reporter.add(tps > 0, "throughput medido", `${tps.toFixed(1)} TPS`);

    const auditRow = await audit(pool);
    reporter.add(
      BigInt(auditRow.divergence) === 0n && BigInt(auditRow.divergent_accounts) === 0n,
      "auditoria apos a carga fecha em zero",
      `divergencia=${auditRow.divergence}, contas=${auditRow.divergent_accounts}`,
    );

    // Sanidade extra: o dinheiro apenas circulou; o total nao pode mudar.
    const expected = BigInt(before.total_balances);
    const total = BigInt(auditRow.total_balances);
    reporter.add(
      total === expected,
      "carga preservou o saldo total da base",
      `${brl(total)} (antes ${brl(expected)})`,
    );
  } finally {
    await pool.end();
  }

  return reporter.finish("CARGA - TRANSFERENCIAS CONCORRENTES");
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main()
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error("[qa] carga falhou:", err);
      process.exit(1);
    });
}
