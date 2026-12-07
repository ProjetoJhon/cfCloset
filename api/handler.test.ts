import { beforeAll, describe, expect, it } from "vitest";

let handler: typeof import("./handler").default;
let restoreRequestUrl: typeof import("./handler").restoreRequestUrl;

beforeAll(async () => {
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://u:p@h/db",
    JWT_SECRET: "test-jwt-secret",
    APP_SLUG: "cfcloset",
    // O handler prepara a conta master no primeiro request. Sem credenciais
    // configuradas ele retorna de imediato; com elas, o teste tentaria abrir o
    // DATABASE_URL falso acima e esperaria o timeout de conexão.
    MASTER_EMAIL: "",
    MASTER_PASSWORD: "",
  });
  const mod = await import("./handler");
  handler = mod.default;
  restoreRequestUrl = mod.restoreRequestUrl;
});

describe("api/handler", () => {
  it("restaura pathname de rewrite mantendo query params originais", () => {
    const req = new Request(
      "https://cfcloset.vercel.app/api/handler?__path=/trpc/catalog.list&batch=1&input=%7B%7D",
    );
    const restored = restoreRequestUrl(req);
    const url = new URL(restored.url);
    expect(url.pathname).toBe("/trpc/catalog.list");
    expect(url.searchParams.get("__path")).toBeNull();
    expect(url.searchParams.get("batch")).toBe("1");
    expect(url.searchParams.get("input")).toBe("{}");
  });

  it("preserva método, headers e corpo bruto em requisições POST", async () => {
    const raw = JSON.stringify({ id: "evt_123", type: "checkout.session.completed" });
    const req = new Request(
      "https://cfcloset.vercel.app/api/handler?__path=/api/payments/webhook/stripe",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": "t=123,v1=abc",
        },
        body: raw,
      },
    );
    const restored = restoreRequestUrl(req);
    expect(new URL(restored.url).pathname).toBe("/api/payments/webhook/stripe");
    expect(restored.method).toBe("POST");
    expect(restored.headers.get("stripe-signature")).toBe("t=123,v1=abc");
    expect(await restored.text()).toBe(raw);
  });

  it("responde /api/health via rewrite da Vercel", async () => {
    const req = new Request("https://cfcloset.vercel.app/api/handler?__path=/api/health");
    const res = await handler.fetch(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("responde /api/health diretamente sem __path", async () => {
    const req = new Request("https://cfcloset.vercel.app/api/health");
    const res = await handler.fetch(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("roteia chamadas tRPC restauradas pelo rewrite", async () => {
    const req = new Request(
      "https://cfcloset.vercel.app/api/handler?__path=/trpc/orders.paymentMethods",
    );
    const res = await handler.fetch(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result?: { data?: { json?: { providers?: unknown[] } } } };
    expect(Array.isArray(body.result?.data?.json?.providers)).toBe(true);
  });
});
