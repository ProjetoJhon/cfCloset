// ── Pagamentos ──────────────────────────────────────────────────────────────
// Princípio central: NENHUM dado de cartão passa por este servidor. Os dois
// provedores usados são "hosted checkout" — o cliente é redirecionado para uma
// página do próprio provedor, digita os dados lá, e volta. O que fica aqui é
// apenas o identificador da sessão.
//
// Regras de segurança aplicadas neste arquivo:
//  1. O valor cobrado NUNCA vem do cliente: o router recalcula a partir do banco
//     e passa o total pronto para cá.
//  2. As chaves vêm de coreEnv().secret() — nunca de código, nunca do navegador.
//  3. Todo webhook tem a assinatura verificada com HMAC-SHA256 em tempo
//     constante, e o payload assinado é o corpo CRU (não o JSON re-serializado).
//  4. Depois de validar a assinatura, o status é confirmado por uma chamada
//     autenticada à API do provedor. O corpo do webhook nunca é a fonte da
//     verdade sobre "foi pago".
//  5. A transição pending → paid é feita com guarda no SQL, então dois webhooks
//     simultâneos não baixam estoque duas vezes.
import { createHmac, timingSafeEqual } from "node:crypto";
import { outboundFetch } from "../_core/fetch.js";

/** Lê segredos em tempo de chamada (sem importar `_core/env` no topo nem usar
 *  `createRequire`, mantendo compatibilidade tanto com testes unitários sem
 *  `DATABASE_URL` quanto com o bundle serverless da Vercel). */
function readSecret(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing secret: ${name}. Configure it in environment variables.`);
  }
  return value;
}

export type Provider = "mercadopago" | "stripe";

export interface CheckoutLine {
  name: string;
  qty: number;
  unitPriceCents: number;
}

export interface CheckoutRequest {
  orderId: string;
  lines: CheckoutLine[];
  shippingCents: number;
  payerEmail: string;
  successUrl: string;
  cancelUrl: string;
  notificationUrl: string;
}

export interface CheckoutResult {
  provider: Provider;
  redirectUrl: string;
  ref: string;
}

/** Qual provedor está configurado. Lido em tempo de chamada (nunca no topo do
 *  módulo) para que uma chave ausente não derrube as páginas que não a usam. */
export function configuredProviders(): Provider[] {
  const out: Provider[] = [];
  if (process.env.MERCADOPAGO_ACCESS_TOKEN) out.push("mercadopago");
  if (process.env.STRIPE_SECRET_KEY) out.push("stripe");
  return out;
}

export function isConfigured(provider: Provider): boolean {
  return configuredProviders().includes(provider);
}

function secretOrNull(name: string): string | null {
  try {
    return readSecret(name);
  } catch {
    return null;
  }
}

// ── Mercado Pago ────────────────────────────────────────────────────────────

export async function createMercadoPagoCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
  const token = readSecret("MERCADOPAGO_ACCESS_TOKEN");
  const body = {
    items: req.lines.map((l) => ({
      title: l.name.slice(0, 250),
      quantity: l.qty,
      unit_price: l.unitPriceCents / 100,
      currency_id: "BRL",
    })),
    shipments: {
      cost: req.shippingCents / 100,
      mode: "not_specified",
    },
    payer: { email: req.payerEmail },
    external_reference: req.orderId,
    statement_descriptor: "CFCLOSET",
    back_urls: {
      success: req.successUrl,
      failure: req.cancelUrl,
      pending: req.successUrl,
    },
    auto_return: "approved",
    notification_url: req.notificationUrl,
  };

  const res = await outboundFetch("https://api.mercadopago.com/checkout/preferences", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      // Chave de idempotência: repetir a chamada não cria duas preferências.
      "X-Idempotency-Key": `order-${req.orderId}`,
    },
    body: JSON.stringify(body),
    timeoutMs: 20_000,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Mercado Pago recusou a criação do checkout (${res.status}): ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as { id?: string; init_point?: string; sandbox_init_point?: string };
  const url = data.init_point ?? data.sandbox_init_point;
  if (!url || !data.id) throw new Error("Mercado Pago não devolveu a URL de pagamento.");
  return { provider: "mercadopago", redirectUrl: url, ref: String(data.id) };
}

/** Confirma o pagamento consultando a API (fonte da verdade). */
export async function fetchMercadoPagoPayment(paymentId: string) {
  const token = readSecret("MERCADOPAGO_ACCESS_TOKEN");
  const res = await outboundFetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    timeoutMs: 20_000,
  });
  if (!res.ok) throw new Error(`Mercado Pago: consulta do pagamento falhou (${res.status})`);
  return (await res.json()) as {
    id: number | string;
    status: string;
    external_reference?: string;
    transaction_amount?: number;
  };
}

/** Busca o pagamento pela referência externa (o id do pedido).
 *
 *  O `paymentRef` gravado no checkout é o id da PREFERÊNCIA, não o id do
 *  pagamento. Consultar `/v1/payments/{preferenceId}` devolve 404; a busca por
 *  `external_reference` é o caminho correto para reconciliar um pedido quando o
 *  webhook atrasa. Prefere um pagamento aprovado se houver mais de uma tentativa.
 */
export async function findMercadoPagoPaymentByExternalReference(orderId: string) {
  const token = readSecret("MERCADOPAGO_ACCESS_TOKEN");
  const url = new URL("https://api.mercadopago.com/v1/payments/search");
  url.searchParams.set("external_reference", orderId);
  url.searchParams.set("sort", "date_created");
  url.searchParams.set("criteria", "desc");

  const res = await outboundFetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    timeoutMs: 20_000,
  });
  if (!res.ok) throw new Error(`Mercado Pago: busca do pagamento falhou (${res.status})`);
  const data = (await res.json()) as {
    results?: Array<{
      id: number | string;
      status: string;
      external_reference?: string;
    }>;
  };
  const results = data.results ?? [];
  return results.find((payment) => payment.status === "approved") ?? results[0] ?? null;
}

/** Assinatura do webhook do Mercado Pago.
 *  manifest = "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
 *  header   = "ts=<ts>,v1=<hmac>"
 *  Sem o segredo configurado, a verificação FALHA (não passa por omissão). */
export function verifyMercadoPagoSignature(input: {
  signatureHeader: string | null;
  requestId: string | null;
  dataId: string | null;
}): boolean {
  const secret = secretOrNull("MERCADOPAGO_WEBHOOK_SECRET");
  if (!secret) return false;
  if (!input.signatureHeader || !input.dataId) return false;

  const parts = new Map<string, string>();
  for (const chunk of input.signatureHeader.split(",")) {
    const [k, v] = chunk.split("=");
    if (k && v) parts.set(k.trim(), v.trim());
  }
  const ts = parts.get("ts");
  const v1 = parts.get("v1");
  if (!ts || !v1) return false;

  // Janela de tolerância: um replay de um webhook antigo é recusado.
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;
  const ageSeconds = Math.abs(Date.now() / 1000 - tsNum);
  if (ageSeconds > 60 * 60 * 24) return false;

  const manifest = `id:${input.dataId};request-id:${input.requestId ?? ""};ts:${ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest("hex");
  return safeEqualHex(expected, v1);
}

// ── Stripe ──────────────────────────────────────────────────────────────────

export async function createStripeCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
  const key = readSecret("STRIPE_SECRET_KEY");
  const form = new URLSearchParams();
  form.set("mode", "payment");
  form.set("success_url", req.successUrl);
  form.set("cancel_url", req.cancelUrl);
  form.set("client_reference_id", req.orderId);
  form.set("metadata[orderId]", req.orderId);
  form.set("customer_email", req.payerEmail);

  req.lines.forEach((l, i) => {
    form.set(`line_items[${i}][quantity]`, String(l.qty));
    form.set(`line_items[${i}][price_data][currency]`, "brl");
    form.set(`line_items[${i}][price_data][unit_amount]`, String(l.unitPriceCents));
    form.set(`line_items[${i}][price_data][product_data][name]`, l.name.slice(0, 250));
  });
  if (req.shippingCents > 0) {
    const i = req.lines.length;
    form.set(`line_items[${i}][quantity]`, "1");
    form.set(`line_items[${i}][price_data][currency]`, "brl");
    form.set(`line_items[${i}][price_data][unit_amount]`, String(req.shippingCents));
    form.set(`line_items[${i}][price_data][product_data][name]`, "Frete");
  }

  const res = await outboundFetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": `order-${req.orderId}`,
    },
    body: form.toString(),
    timeoutMs: 20_000,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Stripe recusou a criação do checkout (${res.status}): ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as { id?: string; url?: string };
  if (!data.url || !data.id) throw new Error("Stripe não devolveu a URL de pagamento.");
  return { provider: "stripe", redirectUrl: data.url, ref: data.id };
}

export async function fetchStripeSession(sessionId: string) {
  const key = readSecret("STRIPE_SECRET_KEY");
  const res = await outboundFetch(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
    { headers: { Authorization: `Bearer ${key}` }, timeoutMs: 20_000 },
  );
  if (!res.ok) throw new Error(`Stripe: consulta da sessão falhou (${res.status})`);
  return (await res.json()) as {
    id: string;
    payment_status: string;
    client_reference_id?: string;
    amount_total?: number;
  };
}

/** Assinatura do webhook do Stripe: header "t=<ts>,v1=<hmac>", payload assinado
 *  = "<ts>.<corpo cru>". Comparação em tempo constante. */
export function verifyStripeSignature(rawBody: string, header: string | null): boolean {
  const secret = secretOrNull("STRIPE_WEBHOOK_SECRET");
  if (!secret || !header) return false;

  let ts: string | null = null;
  const signatures: string[] = [];
  for (const chunk of header.split(",")) {
    const [k, v] = chunk.split("=");
    if (!k || !v) continue;
    if (k.trim() === "t") ts = v.trim();
    if (k.trim() === "v1") signatures.push(v.trim());
  }
  if (!ts || signatures.length === 0) return false;

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;
  if (Math.abs(Date.now() / 1000 - tsNum) > 60 * 60 * 24) return false;

  const expected = createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
  return signatures.some((s) => safeEqualHex(expected, s));
}

// ── util ────────────────────────────────────────────────────────────────────

/** Comparação de strings hexadecimais em tempo constante. */
function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** Frete: regra fixa e transparente (não há integração com transportadora).
 *  Grátis acima de R$ 299; R$ 19,90 abaixo disso. */
export const FREE_SHIPPING_THRESHOLD_CENTS = 29_900;
export const FLAT_SHIPPING_CENTS = 1_990;

export function shippingFor(subtotalCents: number): number {
  if (subtotalCents <= 0) return 0;
  return subtotalCents >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS;
}
