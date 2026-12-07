import { defineConfig } from "vitest/config";
import path from "node:path";

// Vitest needs its OWN config: vite.config.ts sets `root: client/` (so the dev
// server serves the SPA), and vitest would inherit that root and silently never
// discover `server/**/*.test.ts` — exactly the tests AGENT.md tells the agent to
// write. Keep the repo root as the test root and spell the include globs out.
//
// environment: "node" — tests target the business seams (routers/db/services),
// not the DOM; jsdom is deliberately not a dependency.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client/src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
  test: {
    root: import.meta.dirname,
    environment: "node",
    // Importar o grafo completo do servidor (Hono + routers + drizzle) leva
    // alguns segundos em disco frio no Windows. O timeout padrão de 5s corta
    // testes que fazem `await import()` antes de exercitar a rota.
    testTimeout: 15_000,
    hookTimeout: 15_000,
    include: [
      "api/**/*.test.ts",
      "client/src/**/*.test.{ts,tsx}",
      "server/**/*.test.ts",
      "shared/**/*.test.ts",
    ],
  },
});
