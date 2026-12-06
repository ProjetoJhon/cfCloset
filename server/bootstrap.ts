// ── Bootstrap do usuário master ─────────────────────────────────────────────
// A conta master é criada (ou promovida) no boot do servidor a partir de
// MASTER_EMAIL / MASTER_PASSWORD / MASTER_NAME, lidos do ambiente. A senha
// NUNCA aparece no código nem em migration: em dev ela é um secret do app, em
// produção o dono cola o mesmo par em Web Admin → Secrets.
//
// Se as variáveis não existirem, nada acontece — o app sobe normalmente e o
// primeiro cadastro continua sendo um cliente comum.
//
// Os imports são DINÂMICOS de propósito: este módulo é carregado junto com o
// router, e um import estático de `_core/db` abriria uma conexão (e exigiria
// DATABASE_URL) no momento em que qualquer teste importa o router.
let bootstrapPromise: Promise<void> | null = null;

/**
 * Garante a criação/sincronização da conta master a partir das variáveis
 * `MASTER_EMAIL` e `MASTER_PASSWORD`. Retorna uma Promise memoizada por
 * instância para que ambientes serverless (Vercel) possam aguardá-la antes
 * do encerramento da invocação.
 */
export function ensureMasterAccount(): Promise<void> {
  if (bootstrapPromise) return bootstrapPromise;

  const email = process.env.MASTER_EMAIL?.trim().toLowerCase();
  const password = process.env.MASTER_PASSWORD;
  const name = process.env.MASTER_NAME?.trim();
  if (!email || !password) return Promise.resolve();

  bootstrapPromise = (async () => {
    try {
      const [{ eq }, { hash, compare }, { db }, { users }] = await Promise.all([
        import("drizzle-orm"),
        import("bcryptjs"),
        import("./_core/db.js"),
        import("../drizzle/schema.js"),
      ]);

      const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);

      if (!existing) {
        const passwordHash = await hash(password, 10);
        await db
          .insert(users)
          .values({ email, passwordHash, name: name || "Master", role: "master" });
        // eslint-disable-next-line no-console
        console.log(`[bootstrap] conta master criada para ${email}`);
        return;
      }

      // Já existe: garante o papel, a senha configurada e (quando MASTER_NAME
      // está definido) o nome exibido. Sem MASTER_NAME, o nome atual é mantido.
      const samePassword = existing.passwordHash ? await compare(password, existing.passwordHash) : false;
      const sameName = !name || existing.name === name;
      if (existing.role !== "master" || !samePassword || !sameName) {
        await db
          .update(users)
          .set({
            role: "master",
            passwordHash: samePassword ? existing.passwordHash : await hash(password, 10),
            name: name || existing.name,
          })
          .where(eq(users.id, existing.id));
        // eslint-disable-next-line no-console
        console.log(`[bootstrap] conta master sincronizada para ${email}`);
      }
    } catch (e) {
      bootstrapPromise = null;
      // eslint-disable-next-line no-console
      console.error("[bootstrap] falha ao preparar a conta master", e);
    }
  })();

  return bootstrapPromise;
}
