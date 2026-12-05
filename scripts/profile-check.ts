// ── Teste E2E de CONTA/PROFILE pela API real ────────────────────────────────
// Cobre: cadastro, sessão, edição de dados, troca de senha, cartões salvos e a
// conta master. Roda contra a API local (:3001) e limpa o usuário de teste.
//
//   pnpm exec tsx scripts/profile-check.ts
//
// Para conferir a conta master, defina CHECK_MASTER_EMAIL / CHECK_MASTER_PASSWORD
// (o padrão usa MASTER_EMAIL / MASTER_PASSWORD do .env).
import "dotenv/config";
import { eq } from "drizzle-orm";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../server/routers";
import { db } from "../server/_core/db";
import { users } from "../drizzle/schema";
import { sessionCookieName } from "../shared/constants";

const API = process.env.API_CHECK_URL ?? "http://127.0.0.1:3001/trpc";
const COOKIE = sessionCookieName(process.env.APP_SLUG ?? "cfcloset");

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

const stamp = Date.now();
const email = `perfil.${stamp}@example.com`;
const password = "SenhaTeste123";
const newPassword = "SenhaNova456";

async function main() {
  const { trpc } = client();

  try {
    const created = await trpc.auth.signup.mutate({
      name: "Cliente Perfil Teste",
      email,
      password,
    });
    created.email === email && created.role === "user"
      ? ok("cadastro", { email, role: created.role })
      : fail("cadastro", created);

    const me = await trpc.auth.me.query();
    me?.email === email ? ok("sessão após cadastro", me.email) : fail("sessão após cadastro", me);

    const updated = await trpc.profile.update.mutate({
      name: "Cliente Editado",
      phone: "(11) 98888-7777",
      document: "123.456.789-00",
      cep: "01001-000",
      street: "Rua do Perfil",
      number: "42",
      complement: "apto 7",
      district: "Centro",
      city: "São Paulo",
      state: "sp",
    });
    updated?.user.name === "Cliente Editado" &&
    updated?.profile?.city === "São Paulo" &&
    updated?.profile?.state === "SP"
      ? ok("editar perfil", updated.profile)
      : fail("editar perfil", updated);

    const reread = await trpc.profile.get.query();
    reread?.user.name === "Cliente Editado" && reread?.profile?.phone === "(11) 98888-7777"
      ? ok("reler perfil", reread.user.name)
      : fail("reler perfil", reread);

    await trpc.auth.changePassword.mutate({ currentPassword: password, newPassword });
    ok("trocar senha", "senha alterada");

    await trpc.auth.logout.mutate();

    const oldLogin = await trpc.auth.login
      .mutate({ email, password })
      .then(() => null)
      .catch(() => "rejeitado");
    oldLogin === "rejeitado" ? ok("senha antiga rejeitada") : fail("senha antiga rejeitada", oldLogin);

    const relogin = await trpc.auth.login.mutate({ email, password: newPassword });
    relogin.email === email ? ok("login com senha nova", relogin.email) : fail("login com senha nova", relogin);

    const card1 = await trpc.cards.create.mutate({
      label: "Cartão do dia a dia",
      brand: "Visa",
      last4: "4242",
      expMonth: 12,
      expYear: new Date().getFullYear() + 2,
      holderName: "CLIENTE EDITADO",
    });
    card1.isDefault ? ok("primeiro cartão é o principal") : fail("primeiro cartão é o principal", card1);

    const card2 = await trpc.cards.create.mutate({
      label: "Cartão de viagem",
      brand: "Mastercard",
      last4: "1234",
      expMonth: 6,
      expYear: new Date().getFullYear() + 3,
      holderName: "CLIENTE EDITADO",
    });
    !card2.isDefault ? ok("segundo cartão não é principal") : fail("segundo cartão não é principal", card2);

    await trpc.cards.setDefault.mutate({ id: card2.id });
    const afterDefault = await trpc.cards.list.query();
    afterDefault.find((c) => c.id === card2.id)?.isDefault
      ? ok("definir cartão principal")
      : fail("definir cartão principal", afterDefault);

    await trpc.cards.remove.mutate({ id: card2.id });
    const afterRemove = await trpc.cards.list.query();
    afterRemove.length === 1 && afterRemove[0].id === card1.id && afterRemove[0].isDefault
      ? ok("remover cartão e promover outro")
      : fail("remover cartão e promover outro", afterRemove);

    const masterEmail = process.env.CHECK_MASTER_EMAIL ?? process.env.MASTER_EMAIL;
    const masterPassword = process.env.CHECK_MASTER_PASSWORD ?? process.env.MASTER_PASSWORD;
    if (masterEmail && masterPassword) {
      const { trpc: master } = client();
      const masterUser = await master.auth.login.mutate({
        email: masterEmail,
        password: masterPassword,
      });
      masterUser.role === "master"
        ? ok("login master", masterUser.email)
        : fail("login master", masterUser);
    }
  } catch (e) {
    fail("execução", e instanceof Error ? e.message : String(e));
  } finally {
    // Limpa a conta de teste (o cascade remove perfil e cartões).
    await db.delete(users).where(eq(users.email, email)).catch(() => undefined);
  }

  for (const r of results) {
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} verificações passaram.`);
  process.exit(passed === results.length ? 0 : 1);
}

await main();
