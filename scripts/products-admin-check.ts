// ── Teste E2E da gestão de produtos (admin e master) ────────────────────────
// Cobre: criar, editar, excluir em lote, excluir individual e a barreira de
// permissão para contas comuns (user). Roda contra a API local (:3001), limpa
// os produtos e a conta de teste ao final.
//
//   $env:MASTER_EMAIL="trabalhojonatha@hotmail.com"
//   $env:MASTER_PASSWORD="ProjetoJhon"
//   pnpm exec tsx scripts/products-admin-check.ts
import "dotenv/config";
import { eq, inArray } from "drizzle-orm";
import { createTRPCClient, httpBatchLink, TRPCClientError } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../server/routers";
import { db } from "../server/_core/db";
import { products, users } from "../drizzle/schema";
import { sessionCookieName } from "../shared/constants";

const API = process.env.API_CHECK_URL ?? "http://127.0.0.1:3001/trpc";
const COOKIE = sessionCookieName(process.env.APP_SLUG ?? "cfcloset");
const EMAIL = process.env.MASTER_EMAIL;
const PASSWORD = process.env.MASTER_PASSWORD;

if (!EMAIL || !PASSWORD) {
  console.error("[products-admin-check] defina MASTER_EMAIL e MASTER_PASSWORD.");
  process.exit(1);
}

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

async function expectCode(name: string, fn: () => Promise<unknown>, code: string) {
  try {
    await fn();
    fail(name, "esperava erro, mas a chamada passou");
  } catch (err) {
    const got = err instanceof TRPCClientError ? (err.data as { code?: string } | undefined)?.code : undefined;
    got === code ? ok(name, got) : fail(name, err instanceof Error ? err.message : String(err));
  }
}

const stamp = Date.now();
const baseSlug = `teste-admin-${stamp}`;
const email = `admin-check.${stamp}@example.com`;
const password = "SenhaTeste123";

function productInput(slug: string, name: string, priceCents = 9900) {
  return {
    slug,
    name,
    description: "Item criado pelo teste automatizado da gestão de produtos.",
    brand: "CF Closet",
    category: "roupas" as const,
    audience: "feminino" as const,
    priceCents,
    compareAtCents: null,
    stock: 3,
    sizes: ["P", "M"],
    colors: ["Preto"],
    imageUrl: "/products/DgYsSHIiTrA.jpg",
    images: ["/products/DgYsSHIiTrA.jpg"],
    isNew: true,
    isSale: false,
    isActive: true,
  };
}

async function main() {
  const { trpc } = client();
  const master = await trpc.auth.login.mutate({ email: EMAIL!, password: PASSWORD! });
  master.role === "master"
    ? ok("login master", master.email)
    : fail("login master", master);

  const createdIds: string[] = [];
  let testUserId: string | undefined;

  try {
    const first = await trpc.admin.createProduct.mutate(productInput(baseSlug, "Item Teste Admin 1"));
    createdIds.push(first.id);
    const second = await trpc.admin.createProduct.mutate(
      productInput(`${baseSlug}-b`, "Item Teste Admin 2", 12900),
    );
    createdIds.push(second.id);
    const third = await trpc.admin.createProduct.mutate(
      productInput(`${baseSlug}-c`, "Item Teste Admin 3", 15900),
    );
    createdIds.push(third.id);
    createdIds.length === 3 ? ok("criar 3 produtos") : fail("criar 3 produtos", createdIds.length);

    const edited = await trpc.admin.updateProduct.mutate({
      id: first.id,
      name: "Item Teste Admin 1 Editado",
      priceCents: 7990,
      stock: 1,
    });
    edited.name === "Item Teste Admin 1 Editado" && edited.priceCents === 7990
      ? ok("editar produto", { name: edited.name, priceCents: edited.priceCents })
      : fail("editar produto", edited);

    const bulk = await trpc.admin.deleteProducts.mutate({ ids: [second.id, third.id] });
    bulk.deleted === 2 ? ok("excluir 2 produtos em lote", bulk) : fail("excluir 2 produtos em lote", bulk);

    const afterBulk = await trpc.admin.products.query();
    const left = afterBulk.filter((p) => createdIds.includes(p.id));
    left.length === 1 && left[0].id === first.id
      ? ok("lote removeu apenas os selecionados")
      : fail("lote removeu apenas os selecionados", left.map((p) => p.id));
    createdIds.splice(1, 2);

    // Conta comum tentando usar a gestão: precisa ser bloqueada.
    const normal = client();
    const signup = await normal.trpc.auth.signup.mutate({
      name: "Cliente sem permissão",
      email,
      password,
    });
    testUserId = signup.id;
    signup.role === "user" ? ok("conta de teste criada como user") : fail("conta de teste", signup.role);

    await expectCode(
      "user não pode excluir em lote",
      () => normal.trpc.admin.deleteProducts.mutate({ ids: [first.id] }),
      "FORBIDDEN",
    );
    await expectCode(
      "user não pode criar produto",
      () => normal.trpc.admin.createProduct.mutate(productInput(`${baseSlug}-x`, "Proibido")),
      "FORBIDDEN",
    );
    await expectCode(
      "user não pode editar produto",
      () => normal.trpc.admin.updateProduct.mutate({ id: first.id, name: "Proibido" }),
      "FORBIDDEN",
    );

    // Promovido a admin: passa a ter a mesma permissão de catálogo do master.
    await db.update(users).set({ role: "admin" }).where(eq(users.id, signup.id));
    const adminCreated = await normal.trpc.admin.createProduct.mutate(
      productInput(`${baseSlug}-admin`, "Item criado pelo admin"),
    );
    createdIds.push(adminCreated.id);
    adminCreated.id ? ok("admin pode criar produto") : fail("admin pode criar produto", adminCreated);

    const adminEdited = await normal.trpc.admin.updateProduct.mutate({
      id: adminCreated.id,
      name: "Item criado pelo admin (editado)",
    });
    adminEdited.name === "Item criado pelo admin (editado)"
      ? ok("admin pode editar produto")
      : fail("admin pode editar produto", adminEdited);

    const adminBulk = await normal.trpc.admin.deleteProducts.mutate({ ids: [adminCreated.id] });
    adminBulk.deleted === 1 ? ok("admin pode excluir em lote", adminBulk) : fail("admin pode excluir em lote", adminBulk);

    const single = await trpc.admin.deleteProduct.mutate({ id: first.id });
    single.ok ? ok("excluir produto individual") : fail("excluir produto individual", single);
    createdIds.length = 0;

    const finalList = await trpc.admin.products.query();
    finalList.some((p) => p.id === first.id)
      ? fail("produto individual sumiu da listagem")
      : ok("produto individual sumiu da listagem");
  } catch (e) {
    fail("execução", e instanceof Error ? e.message : String(e));
  } finally {
    if (createdIds.length > 0) {
      await db.delete(products).where(inArray(products.id, createdIds)).catch(() => undefined);
    }
    if (testUserId) {
      await db.delete(users).where(eq(users.id, testUserId)).catch(() => undefined);
    }
  }

  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} verificações passaram.`);
  process.exit(passed === results.length ? 0 : 1);
}

await main();
