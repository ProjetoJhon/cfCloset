import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "./db.js";
import { appSecrets } from "../../drizzle/schema.js";

// ─────────────────────────────────────────────────────────────────────────────
// Segredo que assina a sessão (JWT HS256).
//
// Ordem de resolução:
//   1. JWT_SECRET do ambiente, quando configurado (produção gerenciada);
//   2. um valor aleatório gerado UMA vez e guardado em `app_secrets`.
//
// O passo 2 existe para a loja funcionar no dia em que é publicada: antes,
// esquecer o JWT_SECRET no painel deixava o cadastro respondendo 500 DEPOIS de
// inserir o usuário (a conta ficava criada e o cliente via erro). Agora a
// primeira operação de sessão cria o segredo no próprio banco e tudo segue.
//
// O valor nunca é exposto por API; só o booleano "está configurado" aparece no
// /api/health. Como fica no banco, sobrevive a cold starts e a novos deploys.
// ─────────────────────────────────────────────────────────────────────────────

const KEY = "session-jwt";

let cached: Uint8Array | null = null;

function fromEnv(): string {
  return (process.env.JWT_SECRET ?? "").trim();
}

async function readStored(): Promise<string | null> {
  const [row] = await db
    .select({ value: appSecrets.value })
    .from(appSecrets)
    .where(eq(appSecrets.key, KEY))
    .limit(1);
  return row?.value ?? null;
}

/** Segredo efetivo da sessão. Memoizado por instância. */
export async function sessionSecret(): Promise<Uint8Array> {
  if (cached) return cached;

  const envValue = fromEnv();
  if (envValue) {
    cached = new TextEncoder().encode(envValue);
    return cached;
  }

  let value = await readStored();
  if (!value) {
    // Duas instâncias podem gerar ao mesmo tempo: quem inserir primeiro vence,
    // e as duas releem o valor vencedor — nunca ficam com segredos diferentes.
    await db
      .insert(appSecrets)
      .values({ key: KEY, value: randomBytes(48).toString("base64url") })
      .onConflictDoNothing();
    value = await readStored();
  }

  if (!value) {
    throw new Error(
      "Não foi possível inicializar o segredo de sessão. Verifique a conexão com o banco ou defina JWT_SECRET.",
    );
  }

  cached = new TextEncoder().encode(value);
  return cached;
}
