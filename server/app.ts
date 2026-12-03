import { Hono } from "hono";
import { trpcServer } from "@hono/trpc-server";
import { sql } from "drizzle-orm";
import { appRouter } from "./routers.js";
import { paymentsWebhook } from "./webhooks.js";
import { createContext } from "./_core/context.js";
import { db } from "./_core/db.js";
import { serveAppStorage } from "./_core/storage.js";
import { getJob } from "./_core/jobs.js";

/** Remove credenciais de uma mensagem de erro antes de devolvê-la ao cliente. */
function redactDbError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/postgres(ql)?:\/\/[^\s]+/gi, "postgres://***").slice(0, 300);
}

/**
 * Builds the Hono API application without starting an HTTP listener or
 * mounting static files, so it can run both inside the standalone Node server
 * (`server/_core/index.ts`) and inside a Vercel Function (`api/handler.ts`).
 */
export function createApiApp(): Hono {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  // Liveness of the database itself. Kept separate from /api/health so a
  // database outage does not make the process look dead, and vice-versa.
  app.get("/api/health/db", async (c) => {
    const started = Date.now();
    try {
      await db.execute(sql`select 1 as ok`);
      return c.json({ ok: true, db: "up", latencyMs: Date.now() - started });
    } catch (error) {
      return c.json(
        { ok: false, db: "down", error: redactDbError(error), latencyMs: Date.now() - started },
        503,
      );
    }
  });

  // tRPC — all app business endpoints live under /trpc.
  app.use(
    "/trpc/*",
    trpcServer({
      router: appRouter,
      createContext: (_opts, c) => createContext(c),
    }),
  );

  // Payment webhooks: raw HTTP mount (not tRPC) because Stripe signs the RAW
  // body, which a JSON parser would invalidate.
  app.route("/api/payments/webhook", paymentsWebhook);

  // Scoped per-app file storage: 307 → short-lived signed URL.
  app.all("/app-storage/*", (c) => serveAppStorage(c));

  // Platform-signed scheduled-job callback.
  app.post("/api/_jobs/:name", async (c) => {
    const signature = c.req.header("x-platform-signature");
    if (!signature) {
      return c.text("unauthorized (job callback signature required — DESIGN §8.4)", 401);
    }
    const handler = getJob(c.req.param("name"));
    if (!handler) return c.text("no such job", 404);
    try {
      await handler();
      return c.json({ ok: true });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[jobs] "${c.req.param("name")}" failed`, err);
      return c.text("job failed", 500);
    }
  });

  return app;
}
