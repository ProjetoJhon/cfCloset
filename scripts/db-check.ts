// Diagnóstico de integração com o banco (DEV).
// Roda com: pnpm exec tsx scripts/db-check.ts
import "dotenv/config";
import pg from "pg";
import { eq } from "drizzle-orm";
import { db } from "../server/_core/db";
import { env } from "../server/_core/env";
import { products } from "../drizzle/schema";

const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail: unknown = "") =>
  checks.push({ name, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });

const pool = new pg.Pool({
  // On Neon, point the diagnostic at the direct endpoint when the runtime URL
  // uses the pooler: `select … from pg_stat_activity` and the schema checks are
  // easier to reason about on a single session.
  connectionString: process.env.DIRECT_DATABASE_URL || env.databaseUrl,
  max: 2,
});

async function q<T = any>(sql: string, params?: unknown[]): Promise<T[]> {
  const r = await pool.query(sql, params as never[]);
  return r.rows as T[];
}

async function main() {
  // 1. Conexão + versão
  const ver = await q<{ version: string }>("select version()");
  check("conexão TCP (pg)", true, ver[0]?.version?.slice(0, 70));

  // 2. Tabelas esperadas
  const expected = ["files", "order_items", "orders", "payment_events", "products", "users"];
  const tables = await q<{ table_name: string }>(
    "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1",
  );
  const names = tables.map((t) => t.table_name);
  check("tabelas do schema presentes", expected.every((t) => names.includes(t)), names);

  // 3. Migrações
  const migrations = await q<{ hash: string; created_at: string }>(
    "select hash, created_at from drizzle.__drizzle_migrations order by created_at",
  );
  check("migrações aplicadas", migrations.length > 0, migrations.length);

  // 4. Contagens
  const counts: Record<string, number> = {};
  for (const t of expected) {
    const r = await q<{ n: string }>(`select count(*)::text as n from "${t}"`);
    counts[t] = Number(r[0].n);
  }
  check("contagem de linhas", true, counts);

  // 5. Integridade do catálogo
  const bad = await q<{ total: string; sem_imagem: string; preco_invalido: string; desconto_invalido: string }>(
    `select count(*)::text as total,
            count(*) filter (where image_url is null or image_url = '')::text as sem_imagem,
            count(*) filter (where price_cents <= 0 or stock < 0)::text as preco_invalido,
            count(*) filter (where compare_at_cents is not null and compare_at_cents < price_cents)::text as desconto_invalido
       from products`,
  );
  const b = bad[0];
  check(
    "catálogo consistente",
    b.sem_imagem === "0" && b.preco_invalido === "0" && b.desconto_invalido === "0",
    b,
  );

  const dupSlug = await q<{ n: string }>(
    "select count(*)::text as n from (select slug from products group by slug having count(*) > 1) x",
  );
  check("slugs únicos", dupSlug[0].n === "0", dupSlug[0].n);

  // 6. Integridade referencial (órfãos)
  const orphans = await q<{ items_sem_pedido: string; pedidos_sem_usuario: string; eventos_sem_pedido: string; itens_sem_produto: string }>(
    `select
       (select count(*) from order_items oi left join orders o on o.id = oi.order_id where o.id is null)::text as items_sem_pedido,
       (select count(*) from orders o left join users u on u.id = o.user_id where u.id is null)::text as pedidos_sem_usuario,
       (select count(*) from payment_events e left join orders o on o.id = e.order_id where e.order_id is not null and o.id is null)::text as eventos_sem_pedido,
       (select count(*) from order_items oi left join products p on p.id = oi.product_id where oi.product_id is not null and p.id is null)::text as itens_sem_produto`,
  );
  const o = orphans[0];
  check(
    "sem registros órfãos",
    Object.values(o).every((v) => v === "0"),
    o,
  );

  // 7. Totais de pedidos conferem com as linhas
  const orderTotals = await q<{ id: string; total_cents: number; calc: string }>(
    `select o.id, o.total_cents,
            coalesce(sum(oi.unit_price_cents * oi.qty), 0) + o.shipping_cents as calc
       from orders o left join order_items oi on oi.order_id = o.id
      group by o.id, o.total_cents, o.shipping_cents
     having o.total_cents <> coalesce(sum(oi.unit_price_cents * oi.qty), 0) + o.shipping_cents`,
  );
  check("totais de pedidos conferem", orderTotals.length === 0, orderTotals.length);

  // 8. Constraints
  const cons = await q<{ conname: string; contype: string }>(
    "select conname, contype from pg_constraint where connamespace = 'public'::regnamespace order by conname",
  );
  check(
    "constraints (FK/unique/PK)",
    cons.some((c) => c.contype === "f") && cons.some((c) => c.contype === "u") && cons.some((c) => c.contype === "p"),
    { total: cons.length, fk: cons.filter((c) => c.contype === "f").length, uniq: cons.filter((c) => c.contype === "u").length },
  );

  // 9. Índices
  const idx = await q<{ indexname: string }>(
    "select indexname from pg_indexes where schemaname = 'public' order by 1",
  );
  check("índices criados", idx.length >= 6, idx.length);

  // 10. Escrita real via app db (insert -> update -> delete)
  const slug = `zz-db-check-${Date.now()}`;
  try {
    const [created] = await db
      .insert(products)
      .values({
        slug,
        name: "ZZ DB Check",
        category: "roupas",
        audience: "feminino",
        priceCents: 1000,
        stock: 1,
        imageUrl: "/products/placeholder.jpg",
      })
      .returning();
    check("insert via app db", Boolean(created?.id), created?.id);

    const [updated] = await db
      .update(products)
      .set({ name: "ZZ DB Check Atualizado", priceCents: 1200 })
      .where(eq(products.id, created.id))
      .returning();
    check("update via app db", updated?.priceCents === 1200 && updated?.name.endsWith("Atualizado"), updated?.name);

    const [deleted] = await db.delete(products).where(eq(products.id, created.id)).returning();
    check("delete via app db", deleted?.id === created.id, deleted?.id);

    const left = await q<{ n: string }>("select count(*)::text as n from products where slug = $1", [slug]);
    check("limpeza do teste", left[0].n === "0", left[0].n);
  } catch (err) {
    check("ciclo de escrita via app db", false, err instanceof Error ? err.message : String(err));
  }

  // 11. Pool disponível / conexões abertas
  const conns = await q<{ total: string; ativas: string }>(
    `select count(*)::text as total, count(*) filter (where state = 'active')::text as ativas from pg_stat_activity where datname = current_database()`,
  );
  check("pool/conexões", Number(conns[0].total) < 20, conns[0]);

  // Resultado
  for (const c of checks) {
    console.log(`${c.ok ? "OK  " : "FALHA"} | ${c.name} | ${c.detail}`);
  }
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n[db-check] ${checks.length - failed.length}/${checks.length} verificações passaram.`);
  await pool.end();
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("[db-check] erro fatal:", err);
  await pool.end().catch(() => {});
  process.exit(1);
});
