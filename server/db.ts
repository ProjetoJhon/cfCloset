// ── AGENT-OWNED: business data-access ────────────────────────────────────────
// Toda query de catálogo vive aqui; toda query de pedido é escopada por dono
// quando quem chama é um cliente (o router decide o escopo e passa o userId).
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { atomic, db } from "./_core/db.js";
import { orderItems, orders, paymentEvents, products, users } from "../drizzle/schema.js";

export type Product = typeof products.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;

// ── Catálogo ────────────────────────────────────────────────────────────────

export type SortKey = "recent" | "price_asc" | "price_desc";

export interface CatalogFilter {
  category?: string; // roupas | calcados
  audience?: string; // feminino | masculino | infantil | unissex
  onlyNew?: boolean;
  onlySale?: boolean;
  search?: string;
  minPrice?: number;
  maxPrice?: number;
  sort?: SortKey;
  limit?: number;
  offset?: number;
}

function catalogWhere(f: CatalogFilter) {
  const parts = [eq(products.isActive, true)];
  if (f.category) parts.push(eq(products.category, f.category));
  if (f.audience) parts.push(eq(products.audience, f.audience));
  if (f.onlyNew) parts.push(eq(products.isNew, true));
  if (f.onlySale) parts.push(eq(products.isSale, true));
  if (f.minPrice !== undefined) parts.push(gte(products.priceCents, f.minPrice));
  if (f.maxPrice !== undefined) parts.push(lte(products.priceCents, f.maxPrice));
  if (f.search) {
    const term = `%${f.search}%`;
    parts.push(
      or(
        ilike(products.name, term),
        ilike(products.brand, term),
        ilike(products.description, term),
      )!,
    );
  }
  return and(...parts);
}

function orderBy(sort: SortKey | undefined) {
  if (sort === "price_asc") return [asc(products.priceCents), desc(products.createdAt)];
  if (sort === "price_desc") return [desc(products.priceCents), desc(products.createdAt)];
  return [desc(products.createdAt)];
}

export async function listProducts(f: CatalogFilter = {}) {
  return db
    .select()
    .from(products)
    .where(catalogWhere(f))
    .orderBy(...orderBy(f.sort))
    .limit(Math.min(f.limit ?? 60, 120))
    .offset(f.offset ?? 0);
}

export async function countProducts(f: CatalogFilter = {}) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(products)
    .where(catalogWhere(f));
  return row?.n ?? 0;
}

export async function getProductBySlug(slug: string) {
  const [row] = await db.select().from(products).where(eq(products.slug, slug)).limit(1);
  return row ?? null;
}

export async function getProductById(id: string) {
  const [row] = await db.select().from(products).where(eq(products.id, id)).limit(1);
  return row ?? null;
}

export async function getProductsByIds(ids: string[]) {
  if (ids.length === 0) return [];
  return db.select().from(products).where(inArray(products.id, ids));
}

export async function listRelated(product: Product, limit = 4) {
  return db
    .select()
    .from(products)
    .where(
      and(
        eq(products.isActive, true),
        eq(products.category, product.category),
        sql`${products.id} <> ${product.id}`,
      ),
    )
    .orderBy(desc(products.createdAt))
    .limit(limit);
}

export async function listAllProductsAdmin() {
  return db.select().from(products).orderBy(desc(products.createdAt)).limit(300);
}

export interface ProductInput {
  slug: string;
  name: string;
  description: string;
  brand: string;
  category: string;
  audience: string;
  priceCents: number;
  compareAtCents: number | null;
  stock: number;
  sizes: string[];
  colors: string[];
  imageUrl: string;
  images: string[];
  isNew: boolean;
  isSale: boolean;
  isActive: boolean;
}

export async function createProduct(input: ProductInput) {
  const [row] = await db.insert(products).values(input).returning();
  return row;
}

export async function updateProduct(id: string, input: Partial<ProductInput>) {
  const [row] = await db
    .update(products)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(products.id, id))
    .returning();
  return row ?? null;
}

export async function deleteProduct(id: string) {
  const [row] = await db.delete(products).where(eq(products.id, id)).returning();
  return row ?? null;
}

// ── Pedidos ─────────────────────────────────────────────────────────────────

export interface NewOrderItem {
  productId: string;
  name: string;
  brand: string;
  imageUrl: string;
  size: string;
  unitPriceCents: number;
  qty: number;
}

export interface NewOrder {
  userId: string;
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shipCep: string;
  shipStreet: string;
  shipNumber: string;
  shipComplement: string;
  shipDistrict: string;
  shipCity: string;
  shipState: string;
  items: NewOrderItem[];
}

export async function createOrder(input: NewOrder) {
  const { items, ...order } = input;
  // Generate the id up front: `atomic` builds every statement before it runs
  // them, so the order-items insert needs to reference the parent id without
  // reading the order's RETURNING first.
  const id = randomUUID();
  const orderValues = { ...order, id };

  if (items.length === 0) {
    const [row] = await db.insert(orders).values(orderValues).returning();
    return row;
  }

  // A single transaction means a failed item insert cannot leave an orphan
  // order behind (which used to happen when the second statement failed).
  const [created] = await atomic((d) => [
    d.insert(orders).values(orderValues).returning(),
    d.insert(orderItems).values(items.map((i) => ({ ...i, orderId: id }))).returning(),
  ]);
  return created[0];
}

export async function getOrderWithItems(id: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!order) return null;
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, id));
  return { ...order, items };
}

export async function listOrdersByUser(userId: string) {
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt))
    .limit(100);
  if (rows.length === 0) return [];
  const items = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, rows.map((r) => r.id)));
  return rows.map((o) => ({ ...o, items: items.filter((i) => i.orderId === o.id) }));
}

export async function listAllOrders(limit = 200) {
  const rows = await db.select().from(orders).orderBy(desc(orders.createdAt)).limit(limit);
  if (rows.length === 0) return [];
  const items = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, rows.map((r) => r.id)));
  return rows.map((o) => ({ ...o, items: items.filter((i) => i.orderId === o.id) }));
}

export async function setOrderStatus(id: string, status: string) {
  const [row] = await db
    .update(orders)
    .set({ status, updatedAt: new Date() })
    .where(eq(orders.id, id))
    .returning();
  return row ?? null;
}

/** Marca o pedido como pago. O `where status = 'pending'` é o que impede que
 *  dois webhooks simultâneos baixem o estoque duas vezes: só quem consegue
 *  transicionar de 'pending' para 'paid' recebe a linha de volta. */
export async function markOrderPaid(input: {
  id: string;
  provider: string;
  paymentRef: string | null;
  paymentStatus: string;
}) {
  const [row] = await db
    .update(orders)
    .set({
      status: "paid",
      paidAt: new Date(),
      updatedAt: new Date(),
      paymentProvider: input.provider,
      paymentRef: input.paymentRef,
      paymentStatus: input.paymentStatus,
    })
    .where(and(eq(orders.id, input.id), eq(orders.status, "pending")))
    .returning();
  return row ?? null;
}

export async function attachPaymentRef(id: string, provider: string, ref: string) {
  await db
    .update(orders)
    .set({ paymentProvider: provider, paymentRef: ref, updatedAt: new Date() })
    // Only a still-pending order may receive the checkout reference. A webhook
    // can beat the checkout response; in that case `paymentRef` already holds
    // the provider's payment id and must not be overwritten by the preference id.
    .where(and(eq(orders.id, id), eq(orders.status, "pending")));
}

/** Baixa de estoque por linha do pedido, com piso em zero. */
export async function decrementStock(items: { productId: string | null; qty: number }[]) {
  for (const it of items) {
    if (!it.productId) continue;
    await db
      .update(products)
      .set({ stock: sql`greatest(${products.stock} - ${it.qty}, 0)` })
      .where(eq(products.id, it.productId));
  }
}

export async function logPaymentEvent(input: {
  orderId: string | null;
  provider: string;
  kind: string;
  externalId?: string | null;
  detail?: string;
}) {
  // Auditoria nunca deve derrubar o fluxo de pagamento: um evento órfão
  // (pedido inexistente) é descartado em vez de estourar a requisição.
  try {
    await db.insert(paymentEvents).values({
      orderId: input.orderId,
      provider: input.provider,
      kind: input.kind,
      externalId: input.externalId ?? null,
      detail: input.detail ?? "",
    });
  } catch (err) {
    console.warn("[payments] evento não registrado:", (err as Error).message);
  }
}

// ── Usuários (gestão de papéis — master) ────────────────────────────────────

export async function listUsers() {
  return db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(desc(users.createdAt))
    .limit(300);
}

export async function setUserRole(id: string, role: string) {
  const [row] = await db.update(users).set({ role }).where(eq(users.id, id)).returning();
  return row ?? null;
}

export async function findUserByEmail(email: string) {
  const [row] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  return row ?? null;
}

// ── Métricas do painel ──────────────────────────────────────────────────────

export async function adminStats() {
  const [prod] = await db
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where ${products.isActive})::int`,
      lowStock: sql<number>`count(*) filter (where ${products.stock} <= 3)::int`,
    })
    .from(products);
  const [ord] = await db
    .select({
      total: sql<number>`count(*)::int`,
      paid: sql<number>`count(*) filter (where ${orders.status} in ('paid','shipped','delivered'))::int`,
      pending: sql<number>`count(*) filter (where ${orders.status} = 'pending')::int`,
      revenue: sql<number>`coalesce(sum(${orders.totalCents}) filter (where ${orders.status} in ('paid','shipped','delivered')), 0)::int`,
    })
    .from(orders);
  const [usr] = await db.select({ total: sql<number>`count(*)::int` }).from(users);
  return {
    products: prod ?? { total: 0, active: 0, lowStock: 0 },
    orders: ord ?? { total: 0, paid: 0, pending: 0, revenue: 0 },
    users: usr?.total ?? 0,
  };
}
