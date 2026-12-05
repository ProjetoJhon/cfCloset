// ── Cria (ou atualiza) a conta master ───────────────────────────────────────
// Uso:
//   pnpm exec tsx scripts/create-master.ts "Nome" email@exemplo.com "SenhaForte"
//
// Idempotente: se o e-mail já existir, atualiza nome, senha e papel. Serve para
// o ambiente local e para o banco de produção — rode apontando DATABASE_URL para
// a URL direta (não-pooler) do Postgres.
import "dotenv/config";
import { eq } from "drizzle-orm";
import { hash } from "bcryptjs";
import { db } from "../server/_core/db";
import { users } from "../drizzle/schema";

const [name, rawEmail, password] = process.argv.slice(2);

if (!name || !rawEmail || !password) {
  console.error(
    'Uso: pnpm exec tsx scripts/create-master.ts "Nome completo" email@exemplo.com "senha"',
  );
  process.exit(1);
}
if (password.length < 8) {
  console.error("[master] a senha precisa ter ao menos 8 caracteres.");
  process.exit(1);
}

const email = rawEmail.trim().toLowerCase();
const passwordHash = await hash(password, 10);

const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);

if (existing) {
  await db.update(users).set({ name, passwordHash, role: "master" }).where(eq(users.id, existing.id));
  console.log(`[master] conta atualizada: ${email} (${name})`);
} else {
  await db.insert(users).values({ name, email, passwordHash, role: "master" });
  console.log(`[master] conta criada: ${email} (${name})`);
}

process.exit(0);
