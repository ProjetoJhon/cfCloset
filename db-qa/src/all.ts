// ============================================================================
// Runner completo: setup + Etapas 1, 2, 3, 6 (e 4/5/carga sob demanda)
//   pnpm qa:all
//
//   QA_NEON=1  inclui Etapa 4 (branching) e Etapa 5 (PITR)
//   QA_LOAD=1  inclui a carga de transferencias
// ============================================================================
import { main as setup } from "./setup.js";
import { main as stage1 } from "./stage1.js";
import { main as stage2 } from "./stage2.js";
import { main as stage3 } from "./stage3.js";
import { main as stage6 } from "./stage6.js";
import { main as stage4 } from "./stage4.js";
import { main as stage5 } from "./stage5.js";
import { main as load } from "./load.js";
import { qaUrl, redactUrl } from "./lib.js";

interface StageResult {
  name: string;
  ok: boolean;
}

async function run(name: string, fn: () => Promise<boolean>): Promise<StageResult> {
  console.log("");
  console.log(`\u001b[1m>>> ${name}\u001b[0m`);
  try {
    const ok = await fn();
    return { name, ok };
  } catch (err) {
    console.error(`\u001b[31m${name} lancou erro:\u001b[0m`, err);
    return { name, ok: false };
  }
}

async function main() {
  console.log(`[qa] banco de QA: ${redactUrl(qaUrl())}`);
  console.log("[qa] o schema qa_wallet sera RECRIADO (DROP + CREATE).");

  const results: StageResult[] = [];
  results.push(await run("SETUP (schema + seed)", setup));
  if (!results.at(-1)!.ok) {
    console.error("[qa] setup falhou; etapas seguintes nao podem rodar.");
    process.exit(1);
  }

  results.push(await run("ETAPA 1 - DDL e integridade", stage1));
  results.push(await run("ETAPA 2 - ACID e concorrencia", stage2));
  results.push(await run("ETAPA 3 - Recursos avancados", stage3));

  if (process.env.QA_NEON === "1") {
    results.push(await run("ETAPA 4 - Recursos Neon", stage4));
    results.push(await run("ETAPA 5 - Resiliencia e PITR", stage5));
  } else {
    console.log("");
    console.log("[qa] Etapas 4/5 puladas (defina QA_NEON=1 para rodar no Neon).");
  }

  if (process.env.QA_LOAD === "1") {
    results.push(await run("CARGA - transferencias concorrentes", load));
  }

  // Auditoria final SEMPRE por ultimo.
  results.push(await run("ETAPA 6 - Auditoria final", stage6));

  console.log("");
  console.log("  ================= RESUMO GERAL =================");
  for (const result of results) {
    console.log(`  ${result.ok ? "\u001b[32mPASS\u001b[0m" : "\u001b[31mFAIL\u001b[0m"}  ${result.name}`);
  }
  const failed = results.filter((r) => !r.ok);
  console.log("  ================================================");
  if (failed.length === 0) {
    console.log("\u001b[32m  SUITE COMPLETA: todas as etapas passaram.\u001b[0m");
    process.exit(0);
  }
  console.log(`\u001b[31m  SUITE COM FALHAS: ${failed.map((f) => f.name).join(", ")}\u001b[0m`);
  process.exit(1);
}

main().catch((err) => {
  console.error("[qa] runner falhou:", err);
  process.exit(1);
});
