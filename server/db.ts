// ── AGENT-OWNED: business data-access ────────────────────────────────────────
// Toda query de catálogo vive aqui; toda query de pedido é escopada por dono
// quando quem chama é um cliente (o router decide o escopo e passa o userId).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { atomic, db } from "./_core/db.js";
import {
  emailVerifications,
  orderItems,
  orders,
  paymentEvents,
  products,
  profiles,
  savedCards,
  users,
} from "../drizzle/schema.js";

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

/** Exclusão em lote. Devolve quantos itens existiam e foram removidos. */
export async function deleteProducts(ids: string[]) {
  if (ids.length === 0) return { deleted: 0 };
  const rows = await db
    .delete(products)
    .where(inArray(products.id, ids))
    .returning({ id: products.id });
  return { deleted: rows.length };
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

/** Remove a conta recém-criada quando a sessão não pôde ser iniciada. Assim um
 *  cadastro que falhou não deixa um e-mail "preso" sem o cliente conseguir
 *  entrar (o bug que gerava 500 depois do INSERT). */
export async function deleteUserById(id: string) {
  await db.delete(users).where(eq(users.id, id));
}

/** Promove o único usuário da loja quando ainda não existe nenhum master.
 *  É o bootstrap de uma loja recém-publicada: quem criou a primeira conta é o
 *  dono. Com dois ou mais usuários, nada acontece — evita transformar um
 *  cliente em administrador por acidente. */
export async function promoteSoloUserToMaster(userId: string) {
  await db.execute(sql`
    update users set role = 'master'
    where id = ${userId}
      and role <> 'master'
      and not exists (select 1 from users where role = 'master')
      and (select count(*) from users) = 1
  `);
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}

// ── Perfil do cliente ───────────────────────────────────────────────────────

export interface ProfileInput {
  name: string;
  phone: string;
  document: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
}

export async function getProfile(userId: string) {
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return null;
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  return { user, profile: profile ?? null };
}

export async function updateProfile(userId: string, input: ProfileInput) {
  const address = {
    phone: input.phone,
    document: input.document,
    cep: input.cep,
    street: input.street,
    number: input.number,
    complement: input.complement,
    district: input.district,
    city: input.city,
    state: input.state,
    updatedAt: new Date(),
  };
  await atomic((d) => [
    d.update(users).set({ name: input.name }).where(eq(users.id, userId)),
    d
      .insert(profiles)
      .values({ userId, ...address })
      .onConflictDoUpdate({ target: profiles.userId, set: address }),
  ]);
  return getProfile(userId);
}

/** Hash atual, usado só para conferir a senha antes de trocá-la. */
export async function getUserPasswordHash(userId: string) {
  const [row] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.passwordHash ?? null;
}

export async function setUserPasswordHash(userId: string, passwordHash: string) {
  await db.update(users).set({ passwordHash }).where(eq(users.id, userId));
}

// ── Confirmação de e-mail ──────────────────────────────────────────────────
// O acesso já é liberado no cadastro. O token abaixo só prova que a pessoa
// recebeu o e-mail; fica guardado como hash para que um vazamento do banco não
// permita confirmar endereços alheios.

const EMAIL_VERIFICATION_TTL_MS = 48 * 60 * 60 * 1000; // 48 horas

export function hashEmailVerificationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Cria um link novo e invalida os anteriores ainda pendentes do mesmo usuário. */
export async function createEmailVerification(userId: string, email: string) {
  await db
    .delete(emailVerifications)
    .where(and(eq(emailVerifications.userId, userId), isNull(emailVerifications.verifiedAt)));

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);
  await db.insert(emailVerifications).values({
    userId,
    email: email.toLowerCase(),
    tokenHash: hashEmailVerificationToken(token),
    expiresAt,
  });
  return { token, expiresAt };
}

export type EmailVerificationResult =
  | { status: "verified"; email: string; userId: string }
  | { status: "already"; email: string; userId: string }
  | { status: "expired"; email: string; userId: string }
  | { status: "not_found" };

/** Marca o e-mail como confirmado. Idempotente: abrir o link duas vezes não é
 *  erro. */
export async function consumeEmailVerification(token: string): Promise<EmailVerificationResult> {
  const tokenHash = hashEmailVerificationToken(token);
  const [row] = await db
    .select()
    .from(emailVerifications)
    .where(eq(emailVerifications.tokenHash, tokenHash))
    .limit(1);
  if (!row) return { status: "not_found" };
  if (row.verifiedAt) return { status: "already", email: row.email, userId: row.userId };
  if (row.expiresAt.getTime() < Date.now()) {
    return { status: "expired", email: row.email, userId: row.userId };
  }

  const [updated] = await db
    .update(emailVerifications)
    .set({ verifiedAt: new Date() })
    .where(and(eq(emailVerifications.id, row.id), isNull(emailVerifications.verifiedAt)))
    .returning({ email: emailVerifications.email, userId: emailVerifications.userId });

  // Outra requisição confirmou primeiro: devolve o mesmo resultado positivo.
  if (!updated) return { status: "already", email: row.email, userId: row.userId };
  return { status: "verified", email: updated.email, userId: updated.userId };
}

export async function getEmailVerificationStatus(userId: string) {
  const [row] = await db
    .select({
      email: emailVerifications.email,
      verifiedAt: emailVerifications.verifiedAt,
      expiresAt: emailVerifications.expiresAt,
    })
    .from(emailVerifications)
    .where(eq(emailVerifications.userId, userId))
    .orderBy(desc(emailVerifications.createdAt))
    .limit(1);
  return {
    verified: Boolean(row?.verifiedAt),
    email: row?.email ?? null,
    expiresAt: row?.expiresAt ?? null,
  };
}

// ── Cartões salvos (referência do cliente) ──────────────────────────────────

export async function listSavedCards(userId: string) {
  return db
    .select({
      id: savedCards.id,
      provider: savedCards.provider,
      label: savedCards.label,
      brand: savedCards.brand,
      last4: savedCards.last4,
      expMonth: savedCards.expMonth,
      expYear: savedCards.expYear,
      holderName: savedCards.holderName,
      isDefault: savedCards.isDefault,
      createdAt: savedCards.createdAt,
    })
    .from(savedCards)
    .where(eq(savedCards.userId, userId))
    .orderBy(desc(savedCards.isDefault), desc(savedCards.createdAt));
}

export interface SavedCardInput {
  label: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  holderName: string;
}

export async function createSavedCard(userId: string, input: SavedCardInput) {
  const [existing] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(savedCards)
    .where(eq(savedCards.userId, userId));
  const [row] = await db
    .insert(savedCards)
    .values({
      userId,
      provider: "manual",
      label: input.label,
      brand: input.brand,
      last4: input.last4,
      expMonth: input.expMonth,
      expYear: input.expYear,
      holderName: input.holderName,
      isDefault: (existing?.n ?? 0) === 0,
    })
    .returning();
  return row ?? null;
}

export async function deleteSavedCard(userId: string, id: string) {
  const [row] = await db
    .delete(savedCards)
    .where(and(eq(savedCards.id, id), eq(savedCards.userId, userId)))
    .returning({ id: savedCards.id, isDefault: savedCards.isDefault });
  if (!row) return null;

  // Se o cartão removido era o principal, o mais recente assume o lugar.
  if (row.isDefault) {
    const [next] = await db
      .select({ id: savedCards.id })
      .from(savedCards)
      .where(eq(savedCards.userId, userId))
      .orderBy(desc(savedCards.createdAt))
      .limit(1);
    if (next) {
      await db.update(savedCards).set({ isDefault: true }).where(eq(savedCards.id, next.id));
    }
  }
  return row;
}

export async function setDefaultSavedCard(userId: string, id: string) {
  const [owned] = await db
    .select({ id: savedCards.id })
    .from(savedCards)
    .where(and(eq(savedCards.id, id), eq(savedCards.userId, userId)))
    .limit(1);
  if (!owned) return null;

  await atomic((d) => [
    d.update(savedCards).set({ isDefault: false }).where(eq(savedCards.userId, userId)),
    d
      .update(savedCards)
      .set({ isDefault: true })
      .where(and(eq(savedCards.id, id), eq(savedCards.userId, userId))),
  ]);
  return true;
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
