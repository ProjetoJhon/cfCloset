// Teste E2E do catálogo pela API real (tRPC) — inserção, edição e exclusão.
// Roda com: pnpm exec tsx scripts/api-crud-check.ts
// Usa a conta master do .env e limpa o produto de teste ao final.
import "dotenv/config";
import { createTRPCClient, httpBatchLink, TRPCClientError } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../server/routers";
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
  return { trpc, hasSession: () => Boolean(cookie) };
}

async function expectTrpcError(name: string, fn: () => Promise<unknown>, code?: string) {
  try {
    await fn();
    fail(name, "esperava erro, mas a chamada passou");
  } catch (err) {
    const isTrpc = err instanceof TRPCClientError;
    const got = isTrpc ? (err.data as { code?: string } | undefined)?.code : undefined;
    if (isTrpc && (!code || got === code)) ok(name, got ?? err.message);
    else fail(name, err instanceof Error ? err.message : String(err));
  }
}

async function main() {
  const anon = client();
  await expectTrpcError("admin bloqueado sem login", () => anon.trpc.admin.products.query(), "UNAUTHORIZED");

  const { trpc, hasSession } = client();
  const user = await trpc.auth.login.mutate({ email: EMAIL, password: PASSWORD });
  if (!user || user.role !== "master" || !hasSession()) throw new Error("login master não retornou sessão master");
  ok("login master + cookie de sessão", { email: user.email, role: user.role });

  const statsBefore = await trpc.admin.stats.query();
  const users = await trpc.admin.users.query();
  const orders = await trpc.admin.orders.query();
  ok("leitura admin (stats/pedidos/usuários)", {
    produtos: statsBefore.products,
    pedidos: orders.length,
    usuarios: users.length,
  });

  const ts = Date.now();
  const slug = `teste-integracao-db-${ts}`;
  let createdId: string | undefined;

  try {
    // ── INSERT ─────────────────────────────────────────────────────────────
    const created = await trpc.admin.createProduct.mutate({
      slug,
      name: "Produto Teste Integração",
      description: "Item criado pelo teste automatizado de integração com o banco.",
      brand: "CF Closet",
      category: "roupas",
      audience: "feminino",
      priceCents: 9990,
      compareAtCents: 12990,
      stock: 5,
      sizes: ["P", "M"],
      colors: ["Preto"],
      imageUrl: "/products/DgYsSHIiTrA.jpg",
      images: ["/products/DgYsSHIiTrA.jpg"],
      isNew: true,
      isSale: true,
      isActive: true,
    });
    createdId = created.id;
    ok("INSERT via API", { id: created.id, slug: created.slug, priceCents: created.priceCents });

    const adminList = await trpc.admin.products.query();
    const persisted = adminList.find((p) => p.id === createdId);
    if (!persisted) throw new Error("produto não apareceu na listagem admin após o insert");
    ok("INSERT persistiu no banco", {
      encontrado: persisted.slug,
      estoque: persisted.stock,
      marca: persisted.brand,
      tamanhos: persisted.sizes,
    });

    const publicRead = await trpc.catalog.bySlug.query({ slug });
    if (publicRead.product.id !== createdId) throw new Error("leitura pública não encontrou o produto criado");
    ok("leitura pública do item criado", { nome: publicRead.product.name, relacionados: publicRead.related.length });

    // ── EDIT ───────────────────────────────────────────────────────────────
    const updated = await trpc.admin.updateProduct.mutate({
      id: createdId,
      name: "Produto Teste Integração Editado",
      priceCents: 7990,
      compareAtCents: null,
      stock: 2,
      isNew: false,
      isSale: false,
      colors: ["Preto", "Off-white"],
    });
    ok("UPDATE via API", { nome: updated.name, preco: updated.priceCents, estoque: updated.stock });

    const afterEdit = await trpc.catalog.bySlug.query({ slug });
    const p = afterEdit.product;
    if (p.name !== "Produto Teste Integração Editado" || p.priceCents !== 7990 || p.stock !== 2 || p.isSale) {
      throw new Error("edição não persistiu todos os campos");
    }
    ok("UPDATE persistiu no banco", {
      nome: p.name,
      preco: p.priceCents,
      precoDe: p.compareAtCents,
      estoque: p.stock,
      cores: p.colors,
    });

    // ── UNIQUE / CONFLICT ──────────────────────────────────────────────────
    await expectTrpcError(
      "slug duplicado é rejeitado (unique)",
      () =>
        trpc.admin.createProduct.mutate({
          slug,
          name: "Duplicado",
          category: "roupas",
          audience: "feminino",
          priceCents: 1000,
          stock: 1,
          imageUrl: "/products/DgYsSHIiTrA.jpg",
        }),
      "CONFLICT",
    );

    // ── DELETE ─────────────────────────────────────────────────────────────
    const del = await trpc.admin.deleteProduct.mutate({ id: createdId });
    if (!del.ok) throw new Error("delete não retornou ok");
    ok("DELETE via API", del);

    const adminAfter = await trpc.admin.products.query();
    if (adminAfter.some((x) => x.id === createdId)) throw new Error("produto ainda aparece após delete");
    ok("DELETE removeu da listagem admin", { restantes: adminAfter.length });

    await expectTrpcError("item excluído não é mais público", () => trpc.catalog.bySlug.query({ slug }), "NOT_FOUND");

    createdId = undefined;
  } finally {
    if (createdId) {
      await trpc.admin.deleteProduct.mutate({ id: createdId }).catch(() => {});
      results.push({ name: "limpeza do produto de teste", ok: true, detail: "removido no finally" });
    }
  }

  const statsAfter = await trpc.admin.stats.query();
  if (statsAfter.products.total !== statsBefore.products.total) {
    fail("catálogo voltou ao total original", {
      antes: statsBefore.products.total,
      depois: statsAfter.products.total,
    });
  } else {
    ok("catálogo voltou ao total original", statsAfter.products.total);
  }

  await trpc.auth.logout.mutate();
  ok("logout", "sessão encerrada");

  for (const r of results) console.log(`${r.ok ? "OK  " : "FALHA"} | ${r.name} | ${r.detail}`);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n[api-crud-check] ${results.length - failed.length}/${results.length} verificações passaram.`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("[api-crud-check] erro fatal:", err);
  process.exit(1);
});
