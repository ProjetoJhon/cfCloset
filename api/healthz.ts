// ── Health probe independente do app principal ──────────────────────────────
// A Vercel reescreve `/api/health` para esta função (ver `vercel.json`). Ela NÃO
// importa `server/_core/env` nem `server/app`: assim, mesmo quando o handler
// principal não consegue nem carregar por falta de uma variável, este endpoint
// responde e diz exatamente o que está faltando (e se o banco responde).
const EXPECTED_TABLES = ["files", "order_items", "orders", "payment_events", "products", "users"];

function databaseUrl(): string | undefined {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    undefined
  );
}

function driverFor(url: string): "http" | "tcp" {
  const configured = process.env.DB_DRIVER;
  if (configured === "http" || configured === "tcp") return configured;
  try {
    return /(^|\.)neon\.tech$/i.test(new URL(url).hostname) ? "http" : "tcp";
  } catch {
    return "tcp";
  }
}

function redact(message: string): string {
  return message.replace(/postgres(ql)?:\/\/[^\s]+/gi, "postgres://***").slice(0, 300);
}

async function listTables(url: string, driver: "http" | "tcp"): Promise<string[]> {
  if (driver === "http") {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(url);
    const rows = (await sql`
      select table_name
      from information_schema.tables
      where table_schema = 'public'
    `) as unknown as { table_name: string }[];
    return rows.map((row) => row.table_name);
  }

  const pg = (await import("pg")).default;
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5_000 });
  try {
    await client.connect();
    const result = await client.query(
      "select table_name from information_schema.tables where table_schema = 'public'",
    );
    return result.rows.map((row) => String(row.table_name));
  } finally {
    await client.end().catch(() => undefined);
  }
}

export default {
  async fetch(): Promise<Response> {
    const started = Date.now();
    const url = databaseUrl();
    const missing: string[] = [];
    if (!url) missing.push("DATABASE_URL (or POSTGRES_URL)");
    if (!process.env.JWT_SECRET) missing.push("JWT_SECRET");

    const base = {
      service: "cf-closet",
      time: new Date().toISOString(),
      env: {
        databaseUrl: Boolean(url),
        jwtSecret: Boolean(process.env.JWT_SECRET),
        dbDriver: url ? driverFor(url) : null,
        appUrl: Boolean(process.env.APP_URL),
      },
    };

    if (!url) {
      return Response.json(
        { ok: false, ...base, database: { status: "not_configured" }, missing },
        { status: 503 },
      );
    }

    try {
      const tables = await listTables(url, driverFor(url));
      const missingTables = EXPECTED_TABLES.filter((table) => !tables.includes(table));
      const ok = missing.length === 0 && missingTables.length === 0;
      return Response.json(
        {
          ok,
          ...base,
          database: { status: "up", tables, missingTables, latencyMs: Date.now() - started },
          missing,
        },
        { status: ok ? 200 : 503 },
      );
    } catch (error) {
      return Response.json(
        {
          ok: false,
          ...base,
          database: {
            status: "down",
            error: redact(error instanceof Error ? error.message : String(error)),
            latencyMs: Date.now() - started,
          },
          missing,
        },
        { status: 503 },
      );
    }
  },
};
