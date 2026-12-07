import "dotenv/config"; // load .env into process.env before env.ts reads it.
// No-op when .env is absent (platform injects real env) and never overrides
// already-set vars — so it's safe in prod. MUST stay the first import.
import { serve } from "@hono/node-server";
import { createApiApp } from "../app.js";
import { ensureMasterAccount } from "../bootstrap.js";
import { mountClient } from "./serve.js";
import { env } from "./env.js";

// Single process: tRPC API + scoped storage proxy + job callbacks + (prod) SPA.
// A conta master é preparada antes de aceitar requisições: o bootstrap é
// idempotente e não faz nada sem MASTER_EMAIL/MASTER_PASSWORD.
await ensureMasterAccount();
const app = createApiApp();

// Client: prod serves built SPA here; dev is served by Vite (which proxies API).
mountClient(app);

const port = env.isProd ? env.port : env.apiPort;
serve({ fetch: app.fetch, port });
// eslint-disable-next-line no-console
console.log(`[server] listening on :${port} (${env.isProd ? "prod" : "dev-api"})`);
