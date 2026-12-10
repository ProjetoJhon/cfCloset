// ============================================================================
// Etapa 5 - Resiliencia e recuperacao
//   pnpm qa:stage5
//
//   5.1 Queda de conexao no meio de uma transacao multi-etapas: o Postgres
//       precisa desfazer TUDO (ROLLBACK), sem saldo orfao no livro-razao.
//   5.2 PITR no Neon: branch + checkpoint, "exclusao acidental" e restauracao
//       para ~1 minuto antes, comprovando que o dado volta.
//
// Variaveis:
//   QA_PITR=0                  pula o PITR
//   QA_PITR_WAIT_SECONDS       espera antes da exclusao (default 75; min 60)
//   QA_PITR_SOURCE_BRANCH      default qa-pitr-source
//   QA_PITR_RESTORE_BRANCH     default qa-pitr-restore
//   QA_KEEP_BRANCH=1           mantem as branches para inspecao
// ============================================================================
import pg from "pg";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  brl,
  makePool,
  qaDirectUrl,
  qaUrl,
  Reporter,
  sleep,
  sqlStateOf,
} from "./lib.js";
import {
  audit,
  balanceOf,
  createFundedAccount,
  expectAuditZero,
  ledgerCount,
} from "./fixtures.js";
import { setupSchema } from "./setup.js";
import { NeonApi, neonCredentials } from "./neon-api.js";

const PITR_WAIT_SECONDS = Math.max(0, Number(process.env.QA_PITR_WAIT_SECONDS ?? 75));
const SOURCE_BRANCH = (process.env.QA_PITR_SOURCE_BRANCH || "qa-pitr-source").trim();
const RESTORE_BRANCH = (process.env.QA_PITR_RESTORE_BRANCH || "qa-pitr-restore").trim();

async function testRollback(reporter: Reporter, pool: pg.Pool) {
  const source = await createFundedAccount(pool, 50_000);
  const destination = await createFundedAccount(pool, 0);
  const before = await balanceOf(pool, source.accountId);
  const key = `rollback-${Date.now().toString(36)}`;
  const connection = { connectionString: qaDirectUrl(), application_name: "qa-rollback" };

  const victim = new pg.Client(connection);
  const killer = new pg.Client(connection);
  // pg emite 'error' assincronamente quando o backend e derrubado; sem listener
  // o Node encerraria o processo antes de provarmos o ROLLBACK.
  victim.on("error", () => undefined);
  killer.on("error", () => undefined);
  await victim.connect();
  await killer.connect();

  let txId: string | null = null;
  try {
    await victim.query("BEGIN");
    const tx = await victim.query<{ id: string }>(
      `INSERT INTO qa_wallet.transactions
         (idempotency_key, status, type, amount, source_account_id, destination_account_id)
       VALUES ($1, 'PENDING', 'TRANSFER', 1000, $2, $3) RETURNING id`,
      [key, source.accountId, destination.accountId],
    );
    txId = tx.rows[0].id;

    await victim.query(`SELECT qa_wallet.fn_post_entry($1, $2, 'DEBIT', 1000)`, [
      txId,
      source.accountId,
    ]);
    await victim.query(`SELECT qa_wallet.fn_post_entry($1, $2, 'CREDIT', 1000)`, [
      txId,
      destination.accountId,
    ]);
    const pid = await victim.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");

    // Outra sessao derruba a conexao no meio da transacao (sem COMMIT).
    const killed = await killer.query<{ ok: boolean }>("SELECT pg_terminate_backend($1) AS ok", [
      pid.rows[0].pid,
    ]);
    reporter.add(killed.rows[0]?.ok === true, "conexao derrubada no meio da transacao", `pid=${pid.rows[0].pid}`);

    const afterKill = await sqlStateOf(() => victim.query("SELECT 1"));
    reporter.add(afterKill !== null, "sessao vitima nao consegue mais consultar", `detalhe=${afterKill}`);
  } finally {
    await victim.end().catch(() => undefined);
    await killer.end().catch(() => undefined);
  }

  const after = await balanceOf(pool, source.accountId);
  const destinationAfter = await balanceOf(pool, destination.accountId);
  const txGone = await pool.query<{ n: string }>(
    `SELECT count(*) AS n FROM qa_wallet.transactions WHERE idempotency_key = $1`,
    [key],
  );
  const entries = txId ? await ledgerCount(pool, txId) : 0;

  reporter.add(after === before, "ROLLBACK: saldo da origem inalterado", `${brl(before)} -> ${brl(after)}`);
  reporter.add(destinationAfter === 0n, "ROLLBACK: destino nao recebeu nada", brl(destinationAfter));
  reporter.add(Number(txGone.rows[0].n) === 0, "ROLLBACK: transacao nao persistiu", "0 linhas");
  reporter.add(entries === 0, "ROLLBACK: nenhuma partida orfa no livro-razao", `${entries} partidas`);

  const auditRow = await audit(pool);
  reporter.add(BigInt(auditRow.divergence) === 0n, "ROLLBACK: auditoria continua em zero", auditRow.divergence);
}

async function testPitr(reporter: Reporter) {
  const creds = neonCredentials();
  if (!creds) {
    reporter.skip("PITR", "NEON_API_KEY/NEON_PROJECT_ID ausentes");
    return;
  }
  if (process.env.QA_PITR === "0") {
    reporter.skip("PITR", "QA_PITR=0");
    return;
  }

  const api = new NeonApi(creds);
  const main = process.env.QA_MAIN_BRANCH
    ? (await api.findBranchByName(process.env.QA_MAIN_BRANCH)) ?? (await api.getBranch(process.env.QA_MAIN_BRANCH))
    : await api.getDefaultBranch();

  let sourceId: string | null = null;
  let restoreId: string | null = null;
  const keep = process.env.QA_KEEP_BRANCH === "1";

  try {
    for (const name of [SOURCE_BRANCH, RESTORE_BRANCH]) {
      const stale = await api.findBranchByName(name);
      if (stale) {
        await api.deleteBranch(stale.id);
        await sleep(2_000);
      }
    }

    const source = await api.createBranch({
      name: SOURCE_BRANCH,
      parentId: main.id,
      withEndpoint: true,
      maxCu: 0.25,
      minCu: 0.25,
    });
    sourceId = source.branch.id;
    await api.waitForBranchReady(sourceId);
    const sourceDirect = await api.getConnectionUri({ branchId: sourceId, pooled: false });
    reporter.pass("PITR: branch de origem criada", `${SOURCE_BRANCH} (${sourceId})`);

    await setupSchema(sourceDirect, true);
    const pool = makePool(sourceDirect, 3);
    let canaryId: string;
    let checkpoint: string;
    try {
      // 1. Dado que sera "perdido".
      const canaryEmail = `pitr-canary-${Date.now().toString(36)}@qa.local`;
      const canary = await pool.query<{ id: string }>(
        `INSERT INTO qa_wallet.users (email, status_kyc, metadata)
         VALUES ($1, 'approved', '{"pitr":true}'::jsonb) RETURNING id`,
        [canaryEmail],
      );
      canaryId = canary.rows[0].id;
      const clock = await pool.query<{ now: string }>("SELECT now()::text AS now");
      checkpoint = clock.rows[0].now;

      // 2. Um segundo marcador, DEPOIS do checkpoint, para provar que a
      //    restauracao e pontual (nao apenas "head da branch").
      await sleep(5_000);
      await pool.query(
        `INSERT INTO qa_wallet.users (email, status_kyc, metadata)
         VALUES ($1, 'approved', '{"pitr":"depois-do-checkpoint"}'::jsonb)`,
        [`pitr-after-${Date.now().toString(36)}@qa.local`],
      );

      // 3. Espera a janela de PITR do Neon e simula a exclusao acidental.
      const remaining = Math.max(0, PITR_WAIT_SECONDS * 1000 - 5_000);
      console.log(`[qa] PITR: aguardando ${Math.round(remaining / 1000)}s para a janela de restauracao ...`);
      await sleep(remaining);
      await pool.query(`DELETE FROM qa_wallet.users WHERE id = $1`, [canaryId]);
      const stillDeleted = await pool.query(`SELECT 1 FROM qa_wallet.users WHERE id = $1`, [canaryId]);
      reporter.add(stillDeleted.rowCount === 0, "PITR: exclusao acidental confirmada", "canary ausente");
    } finally {
      await pool.end();
    }

    // 4. Restaura para ~3s depois do checkpoint (antes do 2o marcador e da
    //    exclusao). A branch e criada a partir do historico da origem.
    const restoreAt = new Date(new Date(checkpoint).getTime() + 3_000).toISOString();
    console.log(`[qa] PITR: criando ${RESTORE_BRANCH} em ${restoreAt} ...`);
    const restored = await api.createBranch({
      name: RESTORE_BRANCH,
      parentId: sourceId,
      parentTimestamp: restoreAt,
      withEndpoint: true,
      maxCu: 0.25,
      minCu: 0.25,
    });
    restoreId = restored.branch.id;
    await api.waitForBranchReady(restoreId);
    const restoreDirect = await api.getConnectionUri({ branchId: restoreId, pooled: false });
    reporter.pass("PITR: branch restaurada criada", `${RESTORE_BRANCH} (${restoreId})`);

    const restoredPool = makePool(restoreDirect, 2);
    try {
      const recovered = await restoredPool.query<{ n: string }>(
        `SELECT count(*) AS n FROM qa_wallet.users WHERE id = $1`,
        [canaryId],
      );
      const afterMarker = await restoredPool.query<{ n: string }>(
        `SELECT count(*) AS n FROM qa_wallet.users WHERE metadata @> '{"pitr":"depois-do-checkpoint"}'::jsonb`,
      );
      reporter.add(Number(recovered.rows[0].n) === 1, "PITR: dado excluido voltou na branch restaurada", "1 linha");
      reporter.add(
        Number(afterMarker.rows[0].n) === 0,
        "PITR: restauracao e pontual (nao traz dados posteriores)",
        "marcador pos-checkpoint ausente",
      );

      const auditRow = await audit(restoredPool);
      reporter.add(
        BigInt(auditRow.divergence) === 0n,
        "PITR: auditoria da branch restaurada fecha em zero",
        `divergencia=${auditRow.divergence}`,
      );
    } finally {
      await restoredPool.end();
    }
  } finally {
    if (!keep) {
      for (const id of [restoreId, sourceId]) {
        if (id) {
          await api.deleteBranch(id).catch((err) => {
            console.error("[qa] falha ao limpar branch PITR:", (err as Error).message);
          });
        }
      }
    } else {
      console.log(`[qa] QA_KEEP_BRANCH=1: branches ${SOURCE_BRANCH}/${RESTORE_BRANCH} mantidas`);
    }
  }
}

export async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const pool = makePool(qaUrl(), 4);

  try {
    await testRollback(reporter, pool);
    const auditResult = await expectAuditZero(pool);
    reporter.add(auditResult.ok, "auditoria apos o teste de rollback", auditResult.detail);
  } finally {
    await pool.end();
  }

  await testPitr(reporter);
  return reporter.finish("ETAPA 5 - RESILIENCIA E RECUPERACAO");
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main()
    .then((ok) => process.exit(ok ? 0 : 1))
    .catch((err) => {
      console.error("[qa] etapa 5 falhou:", err);
      process.exit(1);
    });
}
