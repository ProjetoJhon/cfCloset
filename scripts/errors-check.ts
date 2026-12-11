// ── Verificação dos ERROS de cadastro e de produto + confirmação de e-mail ───
// Roda contra a API local (:3001). Para cada caso ruim, confere que a resposta
// é um código esperado e que a mensagem em português explica o problema e o
// caminho de solução.
//
//   $env:MASTER_EMAIL="trabalhojonatha@hotmail.com"
//   $env:MASTER_PASSWORD="ProjetoJhon"
//   pnpm exec tsx scripts/errors-check.ts
import "dotenv/config";
import { eq, inArray } from "drizzle-orm";
import { createTRPCClient, httpBatchLink, TRPCClientError } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../server/routers";
import { db } from "../server/_core/db";
import { emailVerifications, products, users } from "../drizzle/schema";
import { sessionCookieName } from "../shared/constants";

const API = process.env.API_CHECK_URL ?? "http://127.0.0.1:3001/trpc";
const COOKIE = sessionCookieName(process.env.APP_SLUG ?? "cfcloset");
const MASTER_EMAIL = process.env.MASTER_EMAIL;
const MASTER_PASSWORD = process.env.MASTER_PASSWORD;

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

/** O tRPC/Zod pode devolver a validação como JSON; extrai a primeira frase. */
function normalizedMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    const issues = Array.isArray(parsed) ? parsed : parsed?.issues;
    if (Array.isArray(issues)) {
      return issues.map((i) => i?.message).filter(Boolean).join(" | ");
    }
    if (typeof parsed?.message === "string") return parsed.message;
  } catch {
    // não é JSON
  }
  return raw;
}

async function expectError(
  name: string,
  fn: () => Promise<unknown>,
  expectedCode: string,
  expectedParts: string[],
) {
  try {
    await fn();
    fail(name, "esperava erro, mas a chamada passou");
    return null;
  } catch (err) {
    const code = err instanceof TRPCClientError ? (err.data as { code?: string } | undefined)?.code : undefined;
    const message = normalizedMessage(err);
    const missing = expectedParts.filter((part) => !message.toLowerCase().includes(part.toLowerCase()));
    if (code !== expectedCode) {
      fail(name, `código ${code ?? "?"} (esperado ${expectedCode}) — ${message}`);
      return null;
    }
    if (missing.length > 0) {
      fail(name, `mensagem sem "${missing.join('", "')}": ${message}`);
      return null;
    }
    ok(name, message);
    return message;
  }
}

const stamp = Date.now();
const email = `erros.${stamp}@example.com`;
const password = "SenhaTeste123";

async function main() {
  const master = client();
  const user = client();
  const createdProductIds: string[] = [];
  let userId: string | undefined;

  try {
    // ── cadastro: mensagens explicativas ───────────────────────────────────
    await expectError(
      "cadastro com e-mail inválido explica o formato",
      () => user.trpc.auth.signup.mutate({ name: "Teste", email: "sem-arroba", password }),
      "BAD_REQUEST",
      ["e-mail válido", "nome@exemplo.com"],
    );
    await expectError(
      "cadastro com senha curta explica o mínimo",
      () => user.trpc.auth.signup.mutate({ name: "Teste", email, password: "123" }),
      "BAD_REQUEST",
      ["8 caracteres", "letras e números"],
    );
    await expectError(
      "cadastro sem nome explica o campo",
      () => user.trpc.auth.signup.mutate({ name: "A", email, password }),
      "BAD_REQUEST",
      ["nome", "2 letras"],
    );
    await expectError(
      "login com senha errada explica e indica o Instagram",
      () => user.trpc.auth.login.mutate({ email, password: "senha-errada" }),
      "UNAUTHORIZED",
      ["incorretos", "Instagram"],
    );

    // ── cadastro válido + confirmação de e-mail ────────────────────────────
    const created = await user.trpc.auth.signup.mutate({
      name: "Cliente Erros Teste",
      email,
      password,
    });
    userId = created.id;
    created.id ? ok("cadastro válido cria a conta") : fail("cadastro válido", created);

    const preview = created.welcomeEmail?.previewUrl ?? "";
    const token = preview ? new URL(preview).searchParams.get("token") ?? "" : "";
    token
      ? ok("cadastro gera link de confirmação de e-mail")
      : fail(
          "cadastro gera link de confirmação de e-mail",
          created.welcomeEmail?.sent
            ? "e-mail enviado, mas sem preview em dev"
            : "sem preview: o servidor não devolveu o link (env.isProd?)",
        );

    // O link de confirmação tem de ir para o MESMO e-mail informado no
    // cadastro — não para um endereço fixo da loja nem para outra conta.
    const [verification] = await db
      .select({ email: emailVerifications.email })
      .from(emailVerifications)
      .where(eq(emailVerifications.userId, created.id))
      .limit(1);
    verification?.email === email.toLowerCase()
      ? ok("confirmação usa o e-mail do cadastro", verification.email)
      : fail("confirmação usa o e-mail do cadastro", verification?.email ?? "nenhum registro");

    if (token) {
      const verified = await user.trpc.auth.verifyEmail.mutate({ token });
      verified.status === "verified"
        ? ok("link de confirmação valida o e-mail", verified.message)
        : fail("link de confirmação valida o e-mail", verified);

      const again = await user.trpc.auth.verifyEmail.mutate({ token });
      again.status === "already"
        ? ok("abrir o link duas vezes não dá erro", again.message)
        : fail("abrir o link duas vezes não dá erro", again);

      const status = await user.trpc.auth.emailStatus.query();
      status.verified ? ok("status mostra e-mail confirmado") : fail("status mostra e-mail confirmado", status);
    }

    await expectError(
      "link de confirmação inválido explica como resolver",
      () => user.trpc.auth.verifyEmail.mutate({ token: "token-que-nao-existe-123" }),
      "NOT_FOUND",
      ["inválido", "peça um novo"],
    );
    await expectError(
      "cadastro repetido explica que é só entrar",
      () => user.trpc.auth.signup.mutate({ name: "Outro", email, password }),
      "CONFLICT",
      ["já tem conta", "Entrar"],
    );

    // ── produto (precisa do master) ────────────────────────────────────────
    if (!MASTER_EMAIL || !MASTER_PASSWORD) {
      fail("login master", "defina MASTER_EMAIL e MASTER_PASSWORD para testar produtos");
    } else {
      const masterUser = await master.trpc.auth.login.mutate({
        email: MASTER_EMAIL,
        password: MASTER_PASSWORD,
      });
      masterUser.role === "master"
        ? ok("login master", masterUser.email)
        : fail("login master", masterUser.role);

      const existing = await master.trpc.admin.products.query();
      const existingSlug = existing[0]?.slug ?? "produto-existente";

      const baseProduct = {
        slug: `erros-check-${stamp}`,
        name: "Produto de teste dos erros",
        description: "Item temporário criado pelo script errors-check.",
        brand: "CF Closet",
        category: "roupas" as const,
        audience: "feminino" as const,
        priceCents: 9900,
        compareAtCents: null,
        stock: 2,
        sizes: ["P"],
        colors: ["Preto"],
        imageUrl: "/products/logo-nova.png",
        images: ["/products/logo-nova.png"],
        isNew: false,
        isSale: false,
        isActive: true,
      };

      await expectError(
        "produto com slug repetido explica como resolver",
        () => master.trpc.admin.createProduct.mutate({ ...baseProduct, slug: existingSlug }),
        "CONFLICT",
        ["Já existe um produto", "Escolha outro slug"],
      );
      await expectError(
        "produto com preço zero explica o valor mínimo",
        () => master.trpc.admin.createProduct.mutate({ ...baseProduct, slug: `${baseProduct.slug}-zero`, priceCents: 0 }),
        "BAD_REQUEST",
        ["maior que zero", "19900"],
      );
      await expectError(
        "produto com preço 'de' menor explica a regra",
        () =>
          master.trpc.admin.createProduct.mutate({
            ...baseProduct,
            slug: `${baseProduct.slug}-compare`,
            priceCents: 19900,
            compareAtCents: 9900,
          }),
        "BAD_REQUEST",
        ["precisa ser maior", "deixe o preço", "branco"],
      );
      await expectError(
        "slug com maiúscula explica o formato",
        () => master.trpc.admin.createProduct.mutate({ ...baseProduct, slug: "Produto Com Espaço" }),
        "BAD_REQUEST",
        ["slug", "letras minúsculas", "hífen"],
      );
      await expectError(
        "produto sem nome explica o campo",
        () => master.trpc.admin.createProduct.mutate({ ...baseProduct, slug: `${baseProduct.slug}-sem-nome`, name: "" }),
        "BAD_REQUEST",
        ["nome do produto"],
      );

      const product = await master.trpc.admin.createProduct.mutate(baseProduct);
      createdProductIds.push(product.id);
      product.id ? ok("produto válido é criado") : fail("produto válido", product);

      await expectError(
        "conta comum não pode criar produto",
        () => user.trpc.admin.createProduct.mutate({ ...baseProduct, slug: `${baseProduct.slug}-user` }),
        "FORBIDDEN",
        ["master"],
      );
    }
  } catch (e) {
    fail("execução", e instanceof Error ? e.message : String(e));
  } finally {
    if (createdProductIds.length > 0) {
      await db.delete(products).where(inArray(products.id, createdProductIds)).catch(() => undefined);
    }
    if (userId) {
      await db.delete(users).where(eq(users.id, userId)).catch(() => undefined);
    }
  }

  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} verificações passaram.`);
  process.exit(passed === results.length ? 0 : 1);
}

await main();
