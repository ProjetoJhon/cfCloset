// ── Firebase Admin (Firestore) ─────────────────────────────────────────────
// Inicialização única do SDK administrativo do Firebase. As credenciais vêm do
// ambiente, nunca do código:
//
//   1. FIREBASE_SERVICE_ACCOUNT_JSON — o JSON inteiro da conta de serviço
//      (aceita também em base64, que é mais fácil de colar no Vercel).
//   2. FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY — os campos separados
//      (a chave privada pode vir com \n escapado).
//   3. GOOGLE_APPLICATION_CREDENTIALS — caminho para o arquivo JSON (ADC).
//
// Em desenvolvimento, definir FIRESTORE_EMULATOR_HOST usa o emulador local e
// dispensa credenciais. O projeto padrão é o do CF Closet.
import { applicationDefault, cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { env } from "./env.js";

const DEFAULT_PROJECT_ID = "cfcloset-81c9e";

function parseServiceAccount(raw: string): Record<string, unknown> | null {
  const value = raw.trim();
  if (!value) return null;
  const candidates = [value];
  // Base64 (com ou sem quebras de linha) — formato comum em painéis de deploy.
  try {
    candidates.push(Buffer.from(value, "base64").toString("utf8"));
  } catch {
    // não era base64; fica só o valor cru
  }
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      // tenta o próximo formato
    }
  }
  return null;
}

function privateKey(): string {
  return (env.config("FIREBASE_PRIVATE_KEY", "") || "").replace(/\\n/g, "\n");
}

export function firebaseProjectId(): string {
  return env.config("FIREBASE_PROJECT_ID", DEFAULT_PROJECT_ID);
}

/** Credenciais disponíveis? Usado para explicar o que falta sem derrubar o app. */
export function firebaseConfigured(): boolean {
  if (env.config("FIRESTORE_EMULATOR_HOST", "")) return true;
  if (env.config("FIREBASE_SERVICE_ACCOUNT_JSON", "")) return true;
  if (env.config("FIREBASE_CLIENT_EMAIL", "") && privateKey()) return true;
  if (env.config("GOOGLE_APPLICATION_CREDENTIALS", "")) return true;
  return false;
}

export function firebaseCredentialHint(): string {
  return (
    "Configure o Firebase com uma conta de serviço: " +
    "FIREBASE_SERVICE_ACCOUNT_JSON (JSON inteiro ou base64) ou " +
    "FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY. " +
    "Para testar sem credenciais, use FIRESTORE_EMULATOR_HOST."
  );
}

let initialized: App | undefined;

export function firebaseApp(): App {
  if (initialized) return initialized;
  const existing = getApps();
  if (existing.length > 0) {
    initialized = existing[0];
    return initialized;
  }

  const projectId = firebaseProjectId();
  const emulator = env.config("FIRESTORE_EMULATOR_HOST", "");

  // O emulador não valida credenciais: basta o projectId.
  if (emulator) {
    initialized = initializeApp({ projectId });
    return initialized;
  }

  const fromJson = parseServiceAccount(env.config("FIREBASE_SERVICE_ACCOUNT_JSON", ""));
  if (fromJson) {
    initialized = initializeApp({
      credential: cert(fromJson as Parameters<typeof cert>[0]),
      projectId: (fromJson.project_id as string | undefined) ?? projectId,
    });
    return initialized;
  }

  const clientEmail = env.config("FIREBASE_CLIENT_EMAIL", "");
  const key = privateKey();
  if (clientEmail && key) {
    initialized = initializeApp({
      credential: cert({ projectId, clientEmail, privateKey: key }),
      projectId,
    });
    return initialized;
  }

  if (env.config("GOOGLE_APPLICATION_CREDENTIALS", "")) {
    initialized = initializeApp({ credential: applicationDefault(), projectId });
    return initialized;
  }

  throw new Error(`Firebase não configurado. ${firebaseCredentialHint()}`);
}

let _firestore: Firestore | undefined;

export function firestore(): Firestore {
  if (!_firestore) _firestore = getFirestore(firebaseApp());
  return _firestore;
}

/** Coleções usadas pelo app, num só lugar. */
export const collections = {
  users: "users",
  profiles: "profiles",
  savedCards: "saved_cards",
  products: "products",
  orders: "orders",
  orderItems: "order_items",
  paymentEvents: "payment_events",
  appSecrets: "app_secrets",
  emailVerifications: "email_verifications",
  files: "files",
} as const;
