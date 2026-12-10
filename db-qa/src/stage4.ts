// ============================================================================
// Etapa 4 - Recursos Neon (branching, cold start, CUs e connection pooling)
//   pnpm qa:stage4
//
// Requer NEON_API_KEY + NEON_PROJECT_ID. Cria uma branch DESCARTÁVEL
// (default: test-stress-branch) a partir da main, com Max CU = 0.25, roda os
// testes destrutivos nela e a exclui no final. A main nunca recebe DDL/DML.
//
// Variaveis:
//   QA_TEST_BRANCH        nome da branch descartavel (default test-stress-branch)
//   QA_MAIN_BRANCH        id/nome da branch pai (default: branch default)
//   QA_NEON_DB            database (default neondb)
//   QA_NEON_ROLE          role (default neondb_owner)
//   QA_CONNECTIONS        conexoes simultaneas (default 1000)
//   QA_CONNECT_BATCH      abertura em lotes (default 100)
//   QA_COLD_START=0       desabilita a medicao de cold start
//   QA_KEEP_BRANCH=1      nao exclui a branch no final (debug)
// ============================================================================
import pg from "pg";
import { neon } from "@neondatabase/serverless";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  brl,
  isNeonUrl,
  makePool,
  percentile,
  redactUrl,
  Reporter,
  sleep,
  timed,
} from "./lib.js";
import { audit, createFundedAccount, transfer } from "./fixtures.js";
import { setupSchema } from "./setup.js";
import { NeonApi, neonCredentials, type NeonEndpoint } from "./neon-api.js";

const TEST_BRANCH = (process.env.QA_TEST_BRANCH || "test-stress-branch").trim();
const CONNECTIONS = Math.max(1, Number(process.env.QA_CONNECTIONS ?? 1000));
const CONNECT_BATCH = Math.max(1, Number(process.env.QA_CONNECT_BATCH ?? 100));
const MAX_CU = 0.25;

function safeBranchName(name: string) {
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(name)) {
    throw new Error(`nome de branch invalido: ${name}`);
  }
}

async function openConnections(
  label: "pooled" | "direct",
  uri: string,
  count: number,
  batchSize: number,
): Promise<{ ok: number; failed: number; times: number[]; errors: Map<string, number> }> {
  const clients: pg.Client[] = [];
  const times: number[] = [];
  const errors = new Map<string, number>();
  let failed = 0;

  for (let offset = 0; offset < count; offset += batchSize) {
    const size = Math.min(batchSize, count - offset);
    await Promise.all(
      Array.from({ length: size }, async () => {
        const client = new pg.Client({
          connectionString: uri,
          connectionTimeoutMillis: 20_000,
          application_name: `qa-${label}`,
        });
        const started = performance.now();
        try {
          await client.connect();
          await client.query("SELECT 1");
          times.push(performance.now() - started);
          clients.push(client);
        } catch (err) {
          failed += 1;
          const code = (err as { code?: string }).code ?? "UNKNOWN";
          errors.set(code, (errors.get(code) ?? 0) + 1);
          await client.end().catch(() => undefined);
        }
      }),
    );
    if ((offset + size) % 250 === 0 || offset + size === count) {
      console.log(
        `  [${label}] ${offset + size}/${count} tentadas, ${clients.length} abertas, ${failed} falha(s)`,
      );
    }
  }

  // Mantem todas abertas ate aqui para provar o limite simultaneo.
  await Promise.allSettled(clients.map((client) => client.end()));
  return { ok: times.length, failed, times, errors };
}

function summarizeErrors(errors: Map<string, number>): string {
  if (errors.size === 0) return "nenhum";
  return [...errors.entries()].map(([code, n]) => `${code}=${n}`).join(", ");
}

async function testColdStart(
  reporter: Reporter,
  api: NeonApi,
  endpoint: NeonEndpoint,
  pooledUri: string,
) {
  if (process.env.QA_COLD_START === "0") {
    reporter.skip("cold start", "QA_COLD_START=0");
    return;
  }

  try {
    // `disabled` forca a suspensao do compute (equivalente pratico a scale-to-zero).
    await api.updateEndpoint(endpoint.id, { disabled: true });
    await api.waitForEndpoint(
      endpoint.id,
      (ep) => ep.disabled === true || ep.current_state !== "active",
      120_000,
    );
    await sleep(Math.min(5_000, Number(process.env.QA_COLD_START_SETTLE_MS ?? 2_000)));
    await api.updateEndpoint(endpoint.id, { disabled: false });
  } catch (err) {
    reporter.skip(
      "cold start",
      `nao foi possivel forcar a suspensao via API: ${(err as Error).message.slice(0, 120)}`,
    );
    return;
  }

  const sql = neon(pooledUri);
  const cold = await timed(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        await sql.query("SELECT 1");
        return true;
      } catch (err) {
        lastError = err;
        await sleep(500);
      }
    }
    throw lastError;
  });
  const warm = await timed(() => sql.query("SELECT 1"));

  reporter.pass(
    "cold start: primeira consulta apos suspensao",
    `${cold.ms} ms (driver HTTP/serverless)`,
    cold.ms,
  );
  reporter.pass("cold start: consulta quente seguinte", `${warm.ms} ms`, warm.ms);
  reporter.pass(
    "cold start: overhead mensuravel",
    `cold/warm = ${warm.ms > 0 ? (cold.ms / warm.ms).toFixed(1) : "n/a"}x`,
  );
}

async function testCuMonitoring(reporter: Reporter, api: NeonApi, endpoint: NeonEndpoint) {
  reporter.add(
    (endpoint.autoscaling_limit_max_cu ?? 99) <= MAX_CU,
    "custo: Max CU limitado a 0.25",
    `max_cu=${endpoint.autoscaling_limit_max_cu ?? "?"}`,
  );

  const now = new Date();
  const from = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  try {
    const history = await api.consumptionHistory(from, now);
    const project = history.projects.find((p) => p.project_id === api.credentials.projectId);
    let computeSeconds = 0;
    let activeSeconds = 0;
    for (const period of project?.periods ?? []) {
      for (const bucket of period.consumption) {
        computeSeconds += Number(bucket.compute_time_seconds ?? 0);
        activeSeconds += Number(bucket.active_time_seconds ?? 0);
      }
    }
    // compute_time_seconds ja e tempo de compute; com max 0.25 CU o custo
    // maximo estimado em CU-hours e proporcional.
    const estimatedCuHours = (computeSeconds / 3600) * (endpoint.autoscaling_limit_max_cu ?? MAX_CU);
    reporter.pass(
      "monitoramento de CUs (ultimas 2h)",
      `compute=${computeSeconds}s, active=${activeSeconds}s, ~${estimatedCuHours.toFixed(3)} CU-h`,
    );
  } catch (err) {
    reporter.skip(
      "monitoramento de CUs",
      `API indisponivel para este plano/projeto: ${(err as Error).message.slice(0, 120)}`,
    );
  }
}

export async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const creds = neonCredentials();

  if (!creds) {
    reporter.skip("Etapa 4 completa", "defina NEON_API_KEY e NEON_PROJECT_ID para rodar no Neon");
    return reporter.finish("ETAPA 4 - RECURSOS NEON");
  }
  safeBranchName(TEST_BRANCH);

  const api = new NeonApi(creds);
  let branchId: string | null = null;
  let deleted = false;

  try {
    // 0. Garante que a branch de teste e descartavel e nao e a main ----------
    const main = process.env.QA_MAIN_BRANCH
      ? (await api.findBranchByName(process.env.QA_MAIN_BRANCH)) ??
        (await api.getBranch(process.env.QA_MAIN_BRANCH))
      : await api.getDefaultBranch();

    if (TEST_BRANCH === main.name) {
      throw new Error("QA_TEST_BRANCH nao pode ser igual a branch principal");
    }
    reporter.pass("branch principal identificada", `${main.name} (${main.id})`);

    const stale = await api.findBranchByName(TEST_BRANCH);
    if (stale) {
      reporter.pass("removendo branch de teste anterior", `${stale.name} (${stale.id})`);
      await api.deleteBranch(stale.id);
      // A API pode levar alguns segundos para liberar o nome.
      await sleep(3_000);
    }

    // 1. Cria branch isolada com Max CU limitado ----------------------------
    const created = await api.createBranch({
      name: TEST_BRANCH,
      parentId: main.id,
      withEndpoint: true,
      maxCu: MAX_CU,
      minCu: 0.25,
      suspendTimeoutSeconds: 60,
    });
    branchId = created.branch.id;
    await api.waitForBranchReady(branchId);
    const endpoints = await api.listEndpoints(branchId);
    const endpoint = endpoints.find((ep) => ep.type === "read_write");
    if (!endpoint) throw new Error("branch de teste sem endpoint read_write");
    reporter.pass(
      "branch de teste criada a partir da main",
      `${TEST_BRANCH} (${branchId}), endpoint ${endpoint.id}`,
    );
    reporter.add(
      (endpoint.autoscaling_limit_max_cu ?? 99) <= MAX_CU,
      "branch de teste com Max CU = 0.25",
      `max_cu=${endpoint.autoscaling_limit_max_cu ?? "?"}`,
    );

    const pooledUri = await api.getConnectionUri({ branchId, pooled: true });
    const directUri = await api.getConnectionUri({ branchId, pooled: false });
    reporter.add(
      isNeonUrl(pooledUri) && /-pooler(?=[./:])/i.test(pooledUri),
      "connection string pooled contem -pooler",
      redactUrl(pooledUri),
    );
    reporter.add(
      !/-pooler(?=[./:])/i.test(directUri),
      "connection string direta sem -pooler",
      redactUrl(directUri),
    );

    // 2. Testes destrutivos SOMENTE na branch ------------------------------
    const setupStarted = performance.now();
    const summary = await setupSchema(directUri, true);
    reporter.pass(
      "schema qa_wallet criado na branch descartavel",
      `${Math.round(performance.now() - setupStarted)} ms, ${summary.ledgerEntries} partidas`,
    );
    reporter.add(summary.balance === 183_000n, "saldo inicial do seed na branch", brl(summary.balance));

    const pool = makePool(pooledUri, 5);
    try {
      const a = await createFundedAccount(pool, 50_000);
      const b = await createFundedAccount(pool, 0);
      const moved = await transfer(pool, `branch-${Date.now().toString(36)}`, a.accountId, b.accountId, 1_000);
      reporter.add(moved.status === "COMPLETED", "transferencia real na branch", `status=${moved.status}`);
      const auditRow = await audit(pool);
      reporter.add(
        BigInt(auditRow.divergence) === 0n,
        "auditoria na branch fecha em zero",
        `divergencia=${auditRow.divergence}`,
      );
    } finally {
      await pool.end();
    }

    const publicBefore = await (async () => {
      const p = makePool(directUri, 2);
      try {
        const res = await p.query<{ n: string }>(
          `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public'`,
        );
        return Number(res.rows[0].n);
      } finally {
        await p.end();
      }
    })();
    reporter.pass("tabelas da aplicacao copiadas para a branch", `${publicBefore} tabela(s) em public`);

    // 3. 1000 conexoes pooled vs direta -------------------------------------
    console.log(`[qa] abrindo ${CONNECTIONS} conexoes pooled ...`);
    const pooled = await openConnections("pooled", pooledUri, CONNECTIONS, CONNECT_BATCH);
    console.log(`[qa] abrindo ${CONNECTIONS} conexoes diretas ...`);
    const direct = await openConnections("direct", directUri, CONNECTIONS, CONNECT_BATCH);

    reporter.add(
      pooled.ok === CONNECTIONS,
      `${CONNECTIONS} conexoes simultaneas via PgBouncer`,
      `${pooled.ok}/${CONNECTIONS} ok, ${pooled.failed} falha(s), p95=${Math.round(percentile(pooled.times, 0.95))} ms`,
    );
    reporter.pass(
      "comparativo de conexoes diretas",
      `${direct.ok}/${CONNECTIONS} ok, ${direct.failed} falha(s) [${summarizeErrors(direct.errors)}], p95=${Math.round(percentile(direct.times, 0.95))} ms`,
    );
    reporter.add(
      pooled.failed === 0,
      "pooling absorve as conexoes simultaneas",
      direct.failed > 0
        ? `${direct.failed} recusadas direto vs 0 no pool`
        : "o compute aceitou 1000 diretas; comparativo informativo",
    );

    // 4. Cold start e CUs ----------------------------------------------------
    await testColdStart(reporter, api, endpoint, pooledUri);
    await testCuMonitoring(reporter, api, endpoint);

    // 5. Destruicao real: drop schema e confirma que a main segue intacta ----
    const dropPool = makePool(directUri, 2);
    try {
      await dropPool.query("DROP SCHEMA qa_wallet CASCADE");
      const gone = await dropPool.query<{ reg: string | null }>(
        `SELECT to_regclass('qa_wallet.users')::text AS reg`,
      );
      reporter.add(gone.rows[0]?.reg === null, "DROP SCHEMA destrutivo executado na branch", "schema ausente");
    } finally {
      await dropPool.end();
    }

    const mainAfter = await api.getBranch(main.id);
    reporter.add(
      mainAfter.id === main.id && mainAfter.current_state !== "deleted",
      "branch principal intacta apos os testes destrutivos",
      `${mainAfter.name} (estado=${mainAfter.current_state ?? "?"})`,
    );

    // 6. Exclusao da branch --------------------------------------------------
    if (process.env.QA_KEEP_BRANCH === "1") {
      reporter.skip("exclusao da branch de teste", "QA_KEEP_BRANCH=1");
    } else {
      await api.deleteBranch(branchId);
      deleted = true;
      const stillThere = await api.findBranchByName(TEST_BRANCH);
      reporter.add(stillThere === null, "branch de teste excluida", `${TEST_BRANCH} nao existe mais`);
    }
  } finally {
    if (branchId && !deleted && process.env.QA_KEEP_BRANCH !== "1") {
      await api.deleteBranch(branchId).catch((err) => {
        console.error("[qa] falha ao limpar branch de teste:", (err as Error).message);
      });
    }
  }

  return reporter.finish("ETAPA 4 - RECURSOS NEON");
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  if (!process.env.QA_DATABASE_URL) {
    // A Etapa 4 nao usa QA_DATABASE_URL (tudo vem da API), mas deixamos claro
    // que a URL de producao nao e necessaria nem sera usada.
    console.log(`[qa] etapa 4 nao usa DATABASE_URL/QA_DATABASE_URL; branch alvo: ${TEST_BRANCH}`);
  }
  main()
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error("[qa] etapa 4 falhou:", err);
      process.exit(1);
    });
}
