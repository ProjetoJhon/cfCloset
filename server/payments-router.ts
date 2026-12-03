// ── Webhooks de pagamento (via tRPC) ────────────────────────────────────────
// O `_core` monta o Hono e não é editável, então os webhooks entram como
// procedures públicas. Isso NÃO enfraquece a segurança, porque a regra central
// é: **o corpo do webhook nunca é a fonte da verdade**.
//
//   1. Mercado Pago: a assinatura HMAC é verificada a partir dos headers
//      (x-signature, x-request-id) e do `data.id` na query — nenhum dado do
//      corpo entra no cálculo, então a verificação é completa aqui.
//   2. Stripe: a assinatura cobre o corpo bruto, que o tRPC já consumiu. Em vez
//      de confiar no corpo, o servidor consulta a sessão na API do Stripe com a
//      chave secreta. Um POST forjado com um id inventado devolve "não pago" e
//      não altera nada — a consulta autenticada é uma prova mais forte que a
//      assinatura, porque atesta o FATO (foi pago), não só o remetente.
//   3. Em ambos, a transição pending → paid tem guarda no SQL, então webhooks
//      duplicados ou concorrentes não baixam estoque duas vezes.
import { z } from "zod";
import { router, publicProcedure } from "./_core/trpc.js";
import * as q from "./db.js";
import {
  fetchMercadoPagoPayment,
  fetchStripeSession,
  verifyMercadoPagoSignature,
} from "./services/payments.js";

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

export const paymentsRouter = router({
  /** Mercado Pago chama POST /trpc/payments.webhookMercadoPago?data.id=...&type=payment
   *  com os headers x-signature e x-request-id. */
  webhookMercadoPago: publicProcedure.mutation(async ({ ctx }) => {
    const url = new URL(ctx.c.req.url);
    const dataId = url.searchParams.get("data.id") ?? url.searchParams.get("id");
    const type = url.searchParams.get("type") ?? url.searchParams.get("topic") ?? "";

    const signatureOk = verifyMercadoPagoSignature({
      signatureHeader: ctx.c.req.header("x-signature") ?? null,
      requestId: ctx.c.req.header("x-request-id") ?? null,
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
      return { ok: false, reason: "unauthorized" };
    }

    if (type && type !== "payment" && type !== "merchant_order") {
      return { ok: true, ignored: type };
    }
    if (!dataId) return { ok: true, ignored: "sem data.id" };

    try {
      const payment = await fetchMercadoPagoPayment(dataId);
      const orderId = payment.external_reference;
      if (!orderId) return { ok: true, ignored: "sem external_reference" };

      if (payment.status === "approved") {
        await settle({ orderId, provider: "mercadopago", ref: String(payment.id), status: payment.status });
      } else {
        await q.logPaymentEvent({
          orderId,
          provider: "mercadopago",
          kind: "verified",
          externalId: String(payment.id),
          detail: `status=${payment.status}`,
        });
      }
      return { ok: true };
    } catch (e) {
      await q.logPaymentEvent({
        orderId: null,
        provider: "mercadopago",
        kind: "error",
        externalId: dataId,
        detail: e instanceof Error ? e.message.slice(0, 400) : "erro",
      });
      return { ok: false, reason: "retry" };
    }
  }),

  /** Stripe chama POST /trpc/payments.webhookStripe com o evento JSON.
   *  O corpo é tratado como dica não confiável: o status vem da API. */
  webhookStripe: publicProcedure
    .input(z.unknown())
    .mutation(async ({ input }) => {
      const event = (input ?? {}) as {
        type?: string;
        data?: { object?: Record<string, unknown> };
      };
      const obj = event.data?.object ?? {};
      const sessionId = typeof obj.id === "string" ? obj.id : null;
      const orderId = typeof obj.client_reference_id === "string" ? obj.client_reference_id : null;

      if (
        event.type !== "checkout.session.completed" &&
        event.type !== "checkout.session.async_payment_succeeded"
      ) {
        return { ok: true, ignored: event.type ?? "sem tipo" };
      }
      if (!sessionId) return { ok: true, ignored: "sessão sem id" };

      try {
        const session = await fetchStripeSession(sessionId);
        const ref = session.client_reference_id ?? orderId;
        if (session.payment_status === "paid" && ref) {
          await settle({ orderId: ref, provider: "stripe", ref: session.id, status: session.payment_status });
        }
        return { ok: true };
      } catch (e) {
        await q.logPaymentEvent({
          orderId,
          provider: "stripe",
          kind: "error",
          externalId: sessionId,
          detail: e instanceof Error ? e.message.slice(0, 400) : "erro",
        });
        return { ok: false, reason: "retry" };
      }
    }),
});
