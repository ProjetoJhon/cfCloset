import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../_core/fetch", () => ({ outboundFetch: vi.fn() }));

import { outboundFetch } from "../_core/fetch";
import {
  configuredProviders,
  findMercadoPagoPaymentByExternalReference,
  FREE_SHIPPING_THRESHOLD_CENTS,
  FLAT_SHIPPING_CENTS,
  isConfigured,
  shippingFor,
  verifyMercadoPagoSignature,
  verifyStripeSignature,
} from "./payments";

// Payment secrets are read from process.env at call time (not at import), so
// these tests can exercise both the configured and the "no key" paths without
// touching the real .env.
const MP_SECRET = "mp-test-secret";
const STRIPE_SECRET = "stripe-test-secret";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(outboundFetch).mockReset();
});

function mpHeader(dataId: string, requestId: string, ts: number, secret = MP_SECRET) {
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
  const v1 = createHmac("sha256", secret).update(manifest).digest("hex");
  return `ts=${ts},v1=${v1}`;
}

function stripeHeader(raw: string, ts: number, secret = STRIPE_SECRET) {
  const v1 = createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
  return `t=${ts},v1=${v1}`;
}

const now = () => Math.floor(Date.now() / 1000);

describe("provedores configurados", () => {
  it("não anuncia provedor sem chave no servidor", () => {
    vi.stubEnv("MERCADOPAGO_ACCESS_TOKEN", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(configuredProviders()).toEqual([]);
    expect(isConfigured("mercadopago")).toBe(false);
    expect(isConfigured("stripe")).toBe(false);
  });

  it("só lista os provedores com chave presente", () => {
    vi.stubEnv("MERCADOPAGO_ACCESS_TOKEN", "mp-token");
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(configuredProviders()).toEqual(["mercadopago"]);

    vi.stubEnv("STRIPE_SECRET_KEY", "sk-test");
    expect(configuredProviders()).toEqual(["mercadopago", "stripe"]);
  });
});

describe("assinatura do webhook Mercado Pago", () => {
  it("aceita uma assinatura válida e recente", () => {
    vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", MP_SECRET);
    const ts = now();
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: mpHeader("123456", "req-1", ts),
        requestId: "req-1",
        dataId: "123456",
      }),
    ).toBe(true);
  });

  it("recusa assinatura de outro pagamento, outro request-id ou corpo adulterado", () => {
    vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", MP_SECRET);
    const ts = now();
    const header = mpHeader("123456", "req-1", ts);

    expect(
      verifyMercadoPagoSignature({ signatureHeader: header, requestId: "req-1", dataId: "999999" }),
    ).toBe(false);
    expect(
      verifyMercadoPagoSignature({ signatureHeader: header, requestId: "req-2", dataId: "123456" }),
    ).toBe(false);
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: header.replace(/v1=\w+/, "v1=deadbeef"),
        requestId: "req-1",
        dataId: "123456",
      }),
    ).toBe(false);
  });

  it("recusa replay antigo (fora da janela de 24h)", () => {
    vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", MP_SECRET);
    const old = now() - 60 * 60 * 25;
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: mpHeader("123456", "req-1", old),
        requestId: "req-1",
        dataId: "123456",
      }),
    ).toBe(false);
  });

  it("falha fechado quando o segredo ou a assinatura não existem", () => {
    vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", "");
    expect(
      verifyMercadoPagoSignature({
        signatureHeader: mpHeader("123456", "req-1", now()),
        requestId: "req-1",
        dataId: "123456",
      }),
    ).toBe(false);

    vi.stubEnv("MERCADOPAGO_WEBHOOK_SECRET", MP_SECRET);
    expect(
      verifyMercadoPagoSignature({ signatureHeader: null, requestId: "req-1", dataId: "123456" }),
    ).toBe(false);
  });
});

describe("reconciliação Mercado Pago", () => {
  it("pesquisa pelo external_reference do pedido, não pelo id da preferência", async () => {
    vi.stubEnv("MERCADOPAGO_ACCESS_TOKEN", "mp-token");
    vi.mocked(outboundFetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [{ id: 987, status: "approved", external_reference: "order-1" }],
        }),
        { status: 200 },
      ),
    );

    const payment = await findMercadoPagoPaymentByExternalReference("order-1");

    expect(payment).toMatchObject({ id: 987, status: "approved" });
    const calledUrl = String(vi.mocked(outboundFetch).mock.calls[0][0]);
    expect(calledUrl).toContain("/v1/payments/search");
    expect(calledUrl).toContain("external_reference=order-1");
  });

  it("prefere a tentativa aprovada quando há mais de uma", async () => {
    vi.stubEnv("MERCADOPAGO_ACCESS_TOKEN", "mp-token");
    vi.mocked(outboundFetch).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [
            { id: 1, status: "rejected", external_reference: "order-1" },
            { id: 2, status: "approved", external_reference: "order-1" },
          ],
        }),
        { status: 200 },
      ),
    );

    const payment = await findMercadoPagoPaymentByExternalReference("order-1");
    expect(payment).toMatchObject({ id: 2, status: "approved" });
  });
});

describe("assinatura do webhook Stripe", () => {
  const raw = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });

  it("aceita uma assinatura válida sobre o corpo cru", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", STRIPE_SECRET);
    expect(verifyStripeSignature(raw, stripeHeader(raw, now()))).toBe(true);
  });

  it("recusa corpo adulterado, segredo errado e assinatura ausente", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", STRIPE_SECRET);
    const ts = now();
    expect(verifyStripeSignature(raw.replace("evt_1", "evt_2"), stripeHeader(raw, ts))).toBe(false);
    expect(verifyStripeSignature(raw, stripeHeader(raw, ts, "outro-segredo"))).toBe(false);
    expect(verifyStripeSignature(raw, null)).toBe(false);
  });

  it("aceita quando uma das assinaturas v1 confere (rotação de segredo)", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", STRIPE_SECRET);
    const ts = now();
    const valid = createHmac("sha256", STRIPE_SECRET).update(`${ts}.${raw}`).digest("hex");
    expect(verifyStripeSignature(raw, `t=${ts},v1=deadbeef,v1=${valid}`)).toBe(true);
  });

  it("recusa replay antigo (fora da janela de 24h)", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", STRIPE_SECRET);
    expect(verifyStripeSignature(raw, stripeHeader(raw, now() - 60 * 60 * 25))).toBe(false);
  });

  it("falha fechado sem segredo configurado", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect(verifyStripeSignature(raw, stripeHeader(raw, now()))).toBe(false);
  });
});

describe("frete", () => {
  it("é grátis a partir de R$ 299 e fixo abaixo disso", () => {
    expect(shippingFor(0)).toBe(0);
    expect(shippingFor(1)).toBe(FLAT_SHIPPING_CENTS);
    expect(shippingFor(FREE_SHIPPING_THRESHOLD_CENTS - 1)).toBe(FLAT_SHIPPING_CENTS);
    expect(shippingFor(FREE_SHIPPING_THRESHOLD_CENTS)).toBe(0);
    expect(shippingFor(FREE_SHIPPING_THRESHOLD_CENTS + 1)).toBe(0);
  });
});
