import { afterEach, describe, expect, it, vi } from "vitest";

// Regressão do incidente de produção: `env.jwtSecret` era lido no load do
// módulo, então um deploy sem JWT_SECRET derrubava o handler inteiro — até o
// catálogo público, que não precisa de sessão, respondia 500. O segredo agora é
// resolvido sob demanda.
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("boot sem JWT_SECRET", () => {
  it("sobe a API e serve /api/health mesmo sem o segredo de sessão", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@127.0.0.1:5432/db");
    vi.stubEnv("JWT_SECRET", "");
    vi.resetModules();

    const { createApiApp } = await import("./app");
    const app = createApiApp();
    const res = await app.request("/api/health");

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
  });

  it("o segredo ausente é cobrado apenas quando a sessão é usada", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://u:p@127.0.0.1:5432/db");
    vi.stubEnv("JWT_SECRET", "");
    vi.resetModules();

    const { env } = await import("./_core/env");
    expect(() => env.jwtSecret).toThrow(/JWT_SECRET/);
  });
});
