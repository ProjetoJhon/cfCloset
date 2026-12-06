// ── Diagnóstico da conexão com o Firestore ──────────────────────────────────
// Lê as credenciais do ambiente, inicializa o Admin SDK e lista as coleções.
// Não grava nada. Use para conferir se a conta de serviço e o banco existem:
//
//   pnpm exec tsx scripts/firebase-check.ts
import "dotenv/config";
import {
  firebaseConfigured,
  firebaseCredentialHint,
  firebaseProjectId,
  firestore,
} from "../server/_core/firebase.js";

async function main() {
  if (!firebaseConfigured()) {
    console.error(`Firebase não configurado. ${firebaseCredentialHint()}`);
    process.exitCode = 1;
    return;
  }

  const projectId = firebaseProjectId();
  try {
    const db = firestore();
    const collections = await db.listCollections();
    console.log(`OK: conectado ao Firestore do projeto ${projectId}.`);
    console.log(
      collections.length > 0
        ? `Coleções encontradas: ${collections.map((c) => c.id).join(", ")}`
        : "Nenhuma coleção criada ainda (o Firestore está vazio).",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Falha ao conectar no Firestore do projeto ${projectId}: ${message}`);
    if (/NOT_FOUND|does not exist|database/i.test(message)) {
      console.error(
        "Crie o banco em Firebase Console → Firestore Database → Criar banco de dados " +
          "(modo produção, região southamerica-east1).",
      );
    }
    if (/PERMISSION_DENIED|permission/i.test(message)) {
      console.error(
        "Confira se a conta de serviço tem o papel Cloud Datastore User (roles/datastore.user) " +
          "e se a API Cloud Firestore está ativa no projeto.",
      );
    }
    process.exitCode = 1;
  }
}

void main();
