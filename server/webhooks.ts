// ── Webhooks de pagamento ───────────────────────────────────────────────────
// Endpoint HTTP cru (não tRPC) porque a assinatura do Stripe é calculada sobre
// o CORPO BRUTO da requisição — um parser JSON intermediário invalidaria a
// verificação. Montado em /api/payments/webhook/:provider.
//
// Ordem de confiança, do mais fraco ao mais forte:
//   corpo do webhook  <  assinatura HMAC válida  <  consulta autenticada à API
// O status final SEMPRE vem da consulta à API do provedor. O corpo só diz
// "olhe este pagamento".
import { Hono } from "hono";
import * as q from "./db.js";
import {
  fetchMercadoPagoPayment,
  fetchStripeSession,
  verifyMercadoPagoSignature,
  verifyStripeSignature,
} from "./services/payments.js";

export const paymentsWebhook = new Hono();

/** Marca pago + baixa estoque, uma única vez. */
async function settle(input: {
  orderId: string;
  provider: "mercadopago" | "stripe";
  ref: string;
  status: string;
}) {
  const order = await q.getOrderWithItems(input.orderId);
  if (!order) return false;
  const paid = await q.markOrderPaid({
    id: order.id,
    provider: input.provider,
    paymentRef: input.ref,
    paymentStatus: input.status,
  });
  // `paid` só vem preenchido se o pedido ainda estava 'pending' — é isso que
  // torna a operação idempotente sob webhooks duplicados ou concorrentes.
  if (paid) {
    await q.decrementStock(order.items.map((i) => ({ productId: i.productId, qty: i.qty })));
    await q.logPaymentEvent({
      orderId: order.id,
      provider: input.provider,
      kind: "verified",
      externalId: input.ref,
      detail: `status=${input.status}`,
    });
  }
  return Boolean(paid);
}

// ── Mercado Pago ────────────────────────────────────────────────────────────
// Notificação: ?type=payment&data.id=<id>  +  headers x-signature, x-request-id
paymentsWebhook.post("/mercadopago", async (c) => {
  const dataId = c.req.query("data.id") ?? c.req.query("id") ?? null;
  const type = c.req.query("type") ?? c.req.query("topic") ?? "";

  const signatureOk = verifyMercadoPagoSignature({
    signatureHeader: c.req.header("x-signature") ?? null,
    requestId: c.req.header("x-request-id") ?? null,
    dataId,
  });

  if (!signatureOk) {
    await q.logPaymentEvent({
      orderId: null,
      provider: "mercadopago",
      kind: "error",
      externalId: dataId,
      detail: "assinatura inválida ou segredo ausente",
    });
    // 401 sem detalhe: não confirmamos ao atacante o que falhou.
    return c.text("unauthorized", 401);
  }

  if (type && type !== "payment" && type !== "merchant_order") {
    return c.json({ ok: true, ignored: type });
  }
  if (!dataId) return c.json({ ok: true, ignored: "sem data.id" });

  try {
    const payment = await fetchMercadoPagoPayment(dataId);
    const orderId = payment.external_reference;
    if (!orderId) return c.json({ ok: true, ignored: "sem external_reference" });

    if (payment.status === "approved") {
      await settle({
        orderId,
        provider: "mercadopago",
        ref: String(payment.id),
        status: payment.status,
      });
    } else {
      await q.logPaymentEvent({
        orderId,
        provider: "mercadopago",
        kind: "verified",
        externalId: String(payment.id),
        detail: `status=${payment.status}`,
      });
    }
    return c.json({ ok: true });
  } catch (e) {
    await q.logPaymentEvent({
      orderId: null,
      provider: "mercadopago",
      kind: "error",
      externalId: dataId,
      detail: e instanceof Error ? e.message.slice(0, 400) : "erro",
    });
    // 500 faz o provedor reenviar — que é o que queremos se a API oscilou.
    return c.text("retry", 500);
  }
});

// ── Stripe ──────────────────────────────────────────────────────────────────
paymentsWebhook.post("/stripe", async (c) => {
  const raw = await c.req.text();
  const signature = c.req.header("stripe-signature") ?? null;

  if (!verifyStripeSignature(raw, signature)) {
    await q.logPaymentEvent({
      orderId: null,
      provider: "stripe",
      kind: "error",
      detail: "assinatura inválida ou segredo ausente",
    });
    return c.text("unauthorized", 401);
  }

  let event: { type?: string; data?: { object?: Record<string, unknown> } };
  try {
    event = JSON.parse(raw);
  } catch {
    return c.text("bad json", 400);
  }

  const obj = event.data?.object ?? {};
  const sessionId = typeof obj.id === "string" ? obj.id : null;
  const orderId = typeof obj.client_reference_id === "string" ? obj.client_reference_id : null;

  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    return c.json({ ok: true, ignored: event.type ?? "sem tipo" });
  }
  if (!sessionId || !orderId) return c.json({ ok: true, ignored: "sessão sem referência" });

  try {
    // Confirma na API: o corpo do evento não é a fonte da verdade.
    const session = await fetchStripeSession(sessionId);
    if (session.payment_status === "paid") {
      await settle({
        orderId: session.client_reference_id ?? orderId,
        provider: "stripe",
        ref: session.id,
        status: session.payment_status,
      });
    }
    return c.json({ ok: true });
  } catch (e) {
    await q.logPaymentEvent({
      orderId,
      provider: "stripe",
      kind: "error",
      externalId: sessionId,
      detail: e instanceof Error ? e.message.slice(0, 400) : "erro",
    });
    return c.text("retry", 500);
  }
});
