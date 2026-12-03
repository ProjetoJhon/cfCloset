import { afterEach, describe, expect, it, vi } from "vitest";
import health from "./healthz";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("api/healthz", () => {
  it("responde 503 e nomeia as variáveis ausentes sem tentar conectar", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("POSTGRES_URL", "");
    vi.stubEnv("POSTGRES_PRISMA_URL", "");
    vi.stubEnv("JWT_SECRET", "");

    const res = await health.fetch();
    const body = (await res.json()) as {
      ok: boolean;
      env: { databaseUrl: boolean; jwtSecret: boolean };
      missing: string[];
      database: { status: string };
    };

    expect(res.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.env).toMatchObject({ databaseUrl: false, jwtSecret: false });
    expect(body.missing.join(" ")).toMatch(/DATABASE_URL/);
    expect(body.missing.join(" ")).toMatch(/JWT_SECRET/);
    expect(body.database.status).toBe("not_configured");
  });
});
