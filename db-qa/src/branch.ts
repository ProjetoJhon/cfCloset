// ============================================================================
// Cria/exclui a branch de desenvolvimento do QA e grava db-qa/.env.qa.
//   pnpm qa:branch            cria/recria a branch "qa-dev" (Max CU 0.25)
//   pnpm qa:branch -- --delete  exclui a branch e o .env.qa
//
// O arquivo .env.qa contem connection strings com senha e NAO deve ser
// versionado (ja esta no .gitignore). Nada aqui toca a branch principal.
// ============================================================================
import { rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Reporter, sleep } from "./lib.js";
import { NeonApi, requireNeonCredentials } from "./neon-api.js";

const BRANCH_NAME = (process.env.QA_DEV_BRANCH || "qa-dev").trim();
const ENV_FILE = fileURLToPath(new URL("../.env.qa", import.meta.url));

async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const api = new NeonApi(requireNeonCredentials());
  const existing = await api.findBranchByName(BRANCH_NAME);

  if (process.argv.includes("--delete")) {
    if (!existing) {
      reporter.skip("excluir branch de QA", `${BRANCH_NAME} nao existe`);
    } else {
      await api.deleteBranch(existing.id);
      reporter.pass("branch de QA excluida", `${BRANCH_NAME} (${existing.id})`);
    }
    await rm(ENV_FILE, { force: true });
    reporter.pass("arquivo .env.qa removido", ENV_FILE);
    return reporter.finish("BRANCH DE QA");
  }

  const main = await api.getDefaultBranch();
  if (existing) {
    if (existing.default || existing.id === main.id) {
      throw new Error(`${BRANCH_NAME} e a branch principal; recusando excluir/criar`);
    }
    await api.deleteBranch(existing.id);
    reporter.pass("branch de QA anterior removida", `${BRANCH_NAME} (${existing.id})`);
    await sleep(3_000);
  }

  const created = await api.createBranch({
    name: BRANCH_NAME,
    parentId: main.id,
    withEndpoint: true,
    maxCu: 0.25,
    minCu: 0.25,
  });
  await api.waitForBranchReady(created.branch.id);
  const endpoints = await api.listEndpoints(created.branch.id);
  const endpoint = endpoints.find((ep) => ep.type === "read_write");
  if (!endpoint) throw new Error("branch criada sem endpoint read_write");

  const pooled = await api.getConnectionUri({ branchId: created.branch.id, pooled: true });
  const direct = await api.getConnectionUri({ branchId: created.branch.id, pooled: false });

  const env = [
    "# Gerado por `pnpm qa:branch`. NAO versionar (connection strings com senha).",
    `QA_DATABASE_URL=${pooled}`,
    `QA_DIRECT_DATABASE_URL=${direct}`,
    `QA_DEV_BRANCH=${BRANCH_NAME}`,
    "",
  ].join("\n");
  await writeFile(ENV_FILE, env, { encoding: "utf8" });

  reporter.pass("branch de QA criada a partir da main", `${BRANCH_NAME} (${created.branch.id})`);
  reporter.pass("Max CU limitado", `max_cu=${endpoint.autoscaling_limit_max_cu ?? "?"}`);
  reporter.pass("connection strings gravadas", ENV_FILE);
  console.log("");
  console.log("  Proximo passo:");
  console.log("    pnpm qa:setup");
  console.log("    pnpm qa:all");
  console.log("  Para excluir a branch depois:");
  console.log("    pnpm qa:branch -- --delete");
  return reporter.finish("BRANCH DE QA");
}

main()
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((err) => {
    console.error("[qa] branch falhou:", err);
    process.exit(1);
  });
