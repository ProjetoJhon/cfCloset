// ============================================================================
// Lista as branches do projeto Neon (auditoria de limpeza).
//   pnpm qa:branches
// ============================================================================
import { Reporter } from "./lib.js";
import { NeonApi, neonCredentials } from "./neon-api.js";

async function main(): Promise<boolean> {
  const reporter = new Reporter();
  const creds = neonCredentials();
  if (!creds) {
    reporter.skip("listar branches", "NEON_API_KEY/NEON_PROJECT_ID ausentes");
    return reporter.finish("BRANCHES NEON");
  }

  const api = new NeonApi(creds);
  const branches = await api.listBranches();
  console.log("");
  console.log("  BRANCHES (projeto " + creds.projectId + ")");
  for (const branch of branches) {
    const tags = [
      branch.default ? "default" : null,
      branch.primary ? "primary" : null,
    ].filter(Boolean);
    console.log(
      `  - ${branch.name.padEnd(28)} ${branch.id.padEnd(30)} estado=${branch.current_state ?? "?"}` +
        (tags.length ? ` [${tags.join(", ")}]` : ""),
    );
  }
  console.log("");
  reporter.pass("branches listadas", `${branches.length} branch(es)`);
  return reporter.finish("BRANCHES NEON");
}

main()
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((err) => {
    console.error("[qa] branches falhou:", err);
    process.exit(1);
  });
