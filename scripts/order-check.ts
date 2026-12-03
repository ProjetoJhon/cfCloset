// Teste E2E do fluxo de PEDIDO pela API real (tRPC) — exercita o caminho de
// escrita no banco que o checkout usa, inclusive a transação de createOrder.
//
// Como nenhum provedor de pagamento está configurado no ambiente local, o
// checkout cria o pedido e depois falha ao abrir a cobrança (BAD_GATEWAY). É
// exatamente esse o ponto testado aqui: o pedido e os itens precisam existir no
// banco, com valores recalculados pelo servidor, e o estoque NÃO pode ser
// baixado antes do pagamento.
//
// Roda com: pnpm exec tsx scripts/order-check.ts
import "dotenv/config";
import { eq } from "drizzle-orm";
import { createTRPCClient, httpBatchLink, TRPCClientError } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../server/routers";
import { db } from "../server/_core/db";
import { orderItems, orders } from "../drizzle/schema";
import { shippingFor } from "../server/services/payments";
import { sessionCookieName } from "../shared/constants";

const API = process.env.API_CHECK_URL ?? "http://127.0.0.1:3001/trpc";
const COOKIE = sessionCookieName(process.env.APP_SLUG ?? "cfcloset");
const EMAIL = process.env.MASTER_EMAIL!;
const PASSWORD = process.env.MASTER_PASSWORD!;

const results: { name: string; ok: boolean; detail: string }[] = [];
const ok = (name: string, detail: unknown = "") =>
  results.push({ name, ok: true, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
const fail = (name: string, detail: unknown) =>
  results.push({ name, ok: false, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });

function client() {
  let cookie = "";
  const fetchWithCookies: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (cookie) headers.set("cookie", cookie);
    const res = await fetch(input, { ...init, headers });
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(";");
      if (pair.startsWith(`${COOKIE}=`)) {
        const value = pair.slice(COOKIE.length + 1);
        cookie = value && !/expires=Thu, 01 Jan 1970/i.test(sc) ? pair : "";
      }
    }
    return res;
  };
  const trpc = createTRPCClient<AppRouter>({
    links: [httpBatchLink({ url: API, transformer: superjson, fetch: fetchWithCookies })],
  });
  return { trpc };
}

async function main() {
  const { trpc } = client();
  await trpc.auth.login.mutate({ email: EMAIL, password: PASSWORD });
  ok("login master", EMAIL);

  const catalog = await trpc.admin.products.query();
  const product = catalog.find((p) => p.isActive && p.stock >= 2) ?? catalog.find((p) => p.isActive);
  if (!product) throw new Error("nenhum produto ativo no catálogo");
  const qty = product.stock >= 2 ? 2 : 1;
  ok("produto escolhido", { nome: product.name, estoque: product.stock, qty });

  const customer = {
    name: "Cliente Teste Integração",
    email: "teste-integracao@example.com",
    phone: "11999999999",
  };
  const shipping = {
    cep: "01001000",
    street: "Rua do Teste",
    number: "10",
    complement: "apto 1",
    district: "Centro",
    city: "São Paulo",
    state: "SP",
  };
  const size = product.sizes[0];

  const before = await trpc.admin.stats.query();

  let orderId: string | null = null;
  try {
    // Duas linhas idênticas: o servidor deve fundir em UMA linha com qty 2.
    await trpc.orders.checkout
      .mutate({
        items: [
          { productId: product.id, qty: 1, size },
          { productId: product.id, qty: qty - 1, size },
        ].filter((l) => l.qty > 0),
        customer,
        shipping,
        provider: "mercadopago",
        origin: "http://localhost:3000",
      })
      .then(() => fail("checkout sem provedor configurado", "esperava BAD_GATEWAY"))
      .catch((err) => {
        const code = err instanceof TRPCClientError ? (err.data as { code?: string })?.code : undefined;
        if (code === "BAD_GATEWAY") ok("checkout sem provedor configurado retorna BAD_GATEWAY", code);
        else fail("checkout sem provedor configurado", err instanceof Error ? err.message : String(err));
      });

    const all = await trpc.admin.orders.query();
    const order = all.find((o) => o.customerEmail === customer.email);
    if (!order) throw new Error("pedido não foi gravado no banco");
    orderId = order.id;

    const expectedSubtotal = product.priceCents * qty;
    const expectedShipping = shippingFor(expectedSubtotal);
    const expectedTotal = expectedSubtotal + expectedShipping;

    const checks: [string, boolean, unknown][] = [
      ["pedido pendente", order.status === "pending", order.status],
      ["sem referência de pagamento", order.paymentRef === null, order.paymentRef],
      ["subtotal recalculado no servidor", order.subtotalCents === expectedSubtotal, `${order.subtotalCents} vs ${expectedSubtotal}`],
      ["frete recalculado no servidor", order.shippingCents === expectedShipping, `${order.shippingCents} vs ${expectedShipping}`],
      ["total = subtotal + frete", order.totalCents === expectedTotal, `${order.totalCents} vs ${expectedTotal}`],
      ["itens fundidos em uma linha", order.items.length === 1, order.items.length],
      ["quantidade somada", order.items[0]?.qty === qty, order.items[0]?.qty],
      ["preço unitário vindo do banco", order.items[0]?.unitPriceCents === product.priceCents, order.items[0]?.unitPriceCents],
      ["item aponta para o pedido", order.items[0]?.orderId === order.id, order.items[0]?.orderId],
    ];
    for (const [name, passed, detail] of checks) (passed ? ok : fail)(name, detail);

    const after = await trpc.admin.stats.query();
    const stockAfter = (await trpc.catalog.bySlug.query({ slug: product.slug })).product.stock;
    (stockAfter === product.stock ? ok : fail)("estoque intacto antes do pagamento", `${stockAfter} vs ${product.stock}`);
    (after.orders.total === before.orders.total + 1 ? ok : fail)(
      "contador de pedidos +1",
      `${before.orders.total} -> ${after.orders.total}`,
    );
  } finally {
    if (orderId) {
      await db.delete(orderItems).where(eq(orderItems.orderId, orderId));
      await db.delete(orders).where(eq(orders.id, orderId));
      const left = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId));
      (left.length === 0 ? ok : fail)("limpeza do pedido de teste", orderId);
    }
  }

  for (const r of results) console.log(`${r.ok ? "OK  " : "FALHA"} | ${r.name} | ${r.detail}`);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n[order-check] ${results.length - failed.length}/${results.length} verificações passaram.`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("[order-check] erro fatal:", err);
  process.exit(1);
});
