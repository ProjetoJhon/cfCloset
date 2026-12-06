// ── Cria o banco Firestore padrão quando ele ainda não existe ───────────────
// Usa a própria conta de serviço configurada em FIREBASE_SERVICE_ACCOUNT_JSON.
// Não imprime a chave privada. Uso:
//
//   pnpm exec tsx scripts/firebase-db-setup.ts
import "dotenv/config";
import { createSign } from "node:crypto";

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID?.trim() || "cfcloset-81c9e";
const LOCATION = process.env.FIRESTORE_LOCATION?.trim() || "southamerica-east1";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

function serviceAccount(): ServiceAccount {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) throw new Error("Defina FIREBASE_SERVICE_ACCOUNT_JSON no .env.");
  const candidates = [raw];
  try {
    candidates.push(Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    // não era base64
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Partial<ServiceAccount>;
      if (parsed.client_email && parsed.private_key) {
        return { client_email: parsed.client_email, private_key: parsed.private_key };
      }
    } catch {
      // tenta o próximo formato
    }
  }
  throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON não contém client_email/private_key.");
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

async function accessToken(account: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: SCOPE,
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  const signature = signer.sign(account.private_key).toString("base64url");
  const assertion = `${header}.${payload}.${signature}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!res.ok || !body.access_token) {
    throw new Error(`Falha ao obter token (${res.status}): ${body.error ?? "sem detalhes"}`);
  }
  return body.access_token;
}

async function api(token: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`https://firestore.googleapis.com/v1/${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

async function main() {
  const account = serviceAccount();
  const token = await accessToken(account);

  const list = await api(token, `projects/${PROJECT_ID}/databases`);
  const listBody = (await list.json().catch(() => ({}))) as {
    databases?: Array<{ name: string; locationId?: string; type?: string }>;
    error?: { message?: string; status?: string };
  };
  if (!list.ok) {
    console.error(`Não foi possível listar os bancos (${list.status}): ${listBody.error?.message}`);
    process.exitCode = 1;
    return;
  }

  const databases = listBody.databases ?? [];
  const existing = databases.find((d) => d.name.endsWith("/databases/(default)"));
  if (existing) {
    console.log(`Firestore já existe: ${existing.name} (${existing.locationId ?? "local não informado"})`);
    return;
  }

  console.log(`Criando Firestore (default) em ${LOCATION}...`);
  const created = await api(token, `projects/${PROJECT_ID}/databases?databaseId=(default)`, {
    method: "POST",
    body: JSON.stringify({
      locationId: LOCATION,
      type: "FIRESTORE_NATIVE",
      concurrencyMode: "OPTIMISTIC",
    }),
  });
  const createdBody = (await created.json().catch(() => ({}))) as {
    name?: string;
    done?: boolean;
    error?: { message?: string; status?: string };
  };
  if (!created.ok) {
    console.error(`Falha ao criar (${created.status}): ${createdBody.error?.message}`);
    process.exitCode = 1;
    return;
  }

  if (createdBody.done) {
    console.log("Firestore criado com sucesso.");
    return;
  }

  // databases.create é uma operação longa; acompanha até terminar.
  if (createdBody.name) {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const op = await api(token, createdBody.name);
      const opBody = (await op.json().catch(() => ({}))) as {
        done?: boolean;
        error?: { message?: string };
      };
      if (opBody.done) {
        if (opBody.error) {
          console.error(`A criação falhou: ${opBody.error.message}`);
          process.exitCode = 1;
        } else {
          console.log("Firestore criado com sucesso.");
        }
        return;
      }
    }
  }

  console.log("A criação foi iniciada. Rode o diagnóstico novamente em alguns instantes.");
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
