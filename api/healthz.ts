// ── Health probe independente do app principal ──────────────────────────────
// A Vercel reescreve `/api/health` para esta função (ver `vercel.json`). Ela NÃO
// importa `server/_core/env` nem `server/app`: assim, mesmo quando o handler
// principal não consegue nem carregar por falta de uma variável, este endpoint
// responde e diz exatamente o que está faltando (e se o banco responde).
import { randomBytes } from "node:crypto";

const EXPECTED_TABLES = [
  "app_secrets",
  "files",
  "order_items",
  "orders",
  "payment_events",
  "products",
  "profiles",
  "saved_cards",
  "users",
];

const SESSION_SECRET_KEY = "session-jwt";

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

type SecretSource = "env" | "database" | "missing";

interface Inspection {
  tables: string[];
  products: number | null;
  users: number | null;
  sessionSecret: SecretSource;
}

/** Garante o segredo de sessão no banco e devolve de onde ele veio.
 *  Mesmo contrato de `server/_core/session-secret.ts`: o /api/health de uma
 *  instalação nova já deixa a loja pronta para o primeiro cadastro, sem exigir
 *  que o dono configure JWT_SECRET no painel. */
async function resolveSessionSecret(
  tables: string[],
  read: () => Promise<boolean>,
  create: () => Promise<boolean>,
): Promise<SecretSource> {
  if ((process.env.JWT_SECRET ?? "").trim()) return "env";
  if (!tables.includes("app_secrets")) return "missing";
  if (await read()) return "database";
  await create();
  return (await read()) ? "database" : "missing";
}

async function inspect(url: string, driver: "http" | "tcp"): Promise<Inspection> {
  if (driver === "http") {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(url);
    const rows = (await sql`
      select table_name
      from information_schema.tables
      where table_schema = 'public'
    `) as unknown as { table_name: string }[];
    const tables = rows.map((row) => row.table_name);

    let products: number | null = null;
    if (tables.includes("products")) {
      const count = (await sql`select count(*)::int as n from products`) as unknown as { n: number }[];
      products = Number(count[0]?.n ?? 0);
    }

    let users: number | null = null;
    if (tables.includes("users")) {
      const count = (await sql`select count(*)::int as n from users`) as unknown as { n: number }[];
      users = Number(count[0]?.n ?? 0);
    }

    const sessionSecret = await resolveSessionSecret(
      tables,
      async () => {
        const found = (await sql`
          select 1 from app_secrets where key = ${SESSION_SECRET_KEY} limit 1
        `) as unknown as unknown[];
        return found.length > 0;
      },
      async () => {
        const value = randomBytes(48).toString("base64url");
        await sql`
          insert into app_secrets (key, value) values (${SESSION_SECRET_KEY}, ${value})
          on conflict (key) do nothing
        `;
        return true;
      },
    );

    return { tables, products, users, sessionSecret };
  }

  const pg = (await import("pg")).default;
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5_000 });
  try {
    await client.connect();
    const result = await client.query(
      "select table_name from information_schema.tables where table_schema = 'public'",
    );
    const tables = result.rows.map((row) => String(row.table_name));

    let products: number | null = null;
    if (tables.includes("products")) {
      const count = await client.query("select count(*)::int as n from products");
      products = Number(count.rows[0]?.n ?? 0);
    }

    let users: number | null = null;
    if (tables.includes("users")) {
      const count = await client.query("select count(*)::int as n from users");
      users = Number(count.rows[0]?.n ?? 0);
    }

    const sessionSecret = await resolveSessionSecret(
      tables,
      async () => {
        const found = await client.query("select 1 from app_secrets where key = $1 limit 1", [
          SESSION_SECRET_KEY,
        ]);
        return (found.rowCount ?? 0) > 0;
      },
      async () => {
        const value = randomBytes(48).toString("base64url");
        await client.query(
          "insert into app_secrets (key, value) values ($1, $2) on conflict (key) do nothing",
          [SESSION_SECRET_KEY, value],
        );
        return true;
      },
    );

    return { tables, products, users, sessionSecret };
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

    const base = {
      service: "cf-closet",
      time: new Date().toISOString(),
      // Qual código está realmente no ar — sem isso, um deploy antigo em cache
      // é indistinguível do atual.
      deploy: {
        commit: (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || null,
        env: process.env.VERCEL_ENV ?? null,
        region: process.env.VERCEL_REGION ?? null,
      },
      env: {
        databaseUrl: Boolean(url),
        jwtSecret: Boolean(process.env.JWT_SECRET),
        dbDriver: url ? driverFor(url) : null,
        appUrl: Boolean(process.env.APP_URL),
        // Só o nome do provedor e se há remetente — nunca a chave nem o valor.
        emailProvider: process.env.RESEND_API_KEY
          ? "resend"
          : process.env.SMTP_HOST
            ? "smtp"
            : "none",
        emailFrom: Boolean(
          (process.env.EMAIL_FROM ?? "").trim() ||
            (process.env.RESEND_FROM_EMAIL ?? "").trim() ||
            (process.env.SMTP_FROM ?? "").trim(),
        ),
      },
    };

    if (!url) {
      if (!(process.env.JWT_SECRET ?? "").trim()) missing.push("JWT_SECRET");
      return Response.json(
        { ok: false, ...base, database: { status: "not_configured" }, missing },
        { status: 503 },
      );
    }

    try {
      const { tables, products, users, sessionSecret } = await inspect(url, driverFor(url));
      const missingTables = EXPECTED_TABLES.filter((table) => !tables.includes(table));
      if (sessionSecret === "missing") missing.push("JWT_SECRET");
      const ok = missing.length === 0 && missingTables.length === 0;
      return Response.json(
        {
          ok,
          ...base,
          database: {
            status: "up",
            tables,
            missingTables,
            products,
            users,
            sessionSecret,
            latencyMs: Date.now() - started,
          },
          missing,
        },
        { status: ok ? 200 : 503 },
      );
    } catch (error) {
      if (!(process.env.JWT_SECRET ?? "").trim()) missing.push("JWT_SECRET");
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
