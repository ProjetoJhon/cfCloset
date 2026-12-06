import "dotenv/config"; // so `drizzle-kit generate/migrate` sees DATABASE_URL from .env
import { defineConfig } from "drizzle-kit";

// Postgres dialect is FIXED by the template (DESIGN §5.1). Runtime queries pick
// their driver via DB_DRIVER (node-postgres TCP or Neon HTTP, see _core/db.ts),
// but drizzle-kit migrate ALWAYS connects over TCP with DATABASE_URL — on Neon
// prefer the direct (non-pooler) connection string. Ordered migration files
// under drizzle/migrations are the source of truth for prod promotion
// (DESIGN §5.5.1) — never diff a live DB.
//
// The fallbacks mirror server/_core/env.ts: a Vercel/Neon integration may inject
// POSTGRES_URL instead of DATABASE_URL, and migrations must still find the DB.
// On Neon, migrations should use the DIRECT (non-pooler) URL: drizzle-kit speaks
// the Postgres wire protocol and the pooler is tuned for many short-lived app
// connections, not schema changes. `DIRECT_DATABASE_URL` keeps that separate
// from the pooled URL the serverless runtime uses.
const url =
  process.env.DIRECT_DATABASE_URL ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.POSTGRES_PRISMA_URL;

if (!url) {
  throw new Error(
    "drizzle.config: defina DATABASE_URL (ou POSTGRES_URL / POSTGRES_PRISMA_URL).",
  );
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./drizzle/schema.ts",
  out: "./drizzle/migrations",
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
