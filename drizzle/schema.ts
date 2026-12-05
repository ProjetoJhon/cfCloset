import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  integer,
  boolean,
  json,
} from "drizzle-orm/pg-core";

// ─────────────────────────────────────────────────────────────────────────────
// SYSTEM TABLE — managed by the scaffold. The Agent MUST NOT redefine or drop
// the auth columns here; it only ADDS business tables below (DESIGN §5.1).
//
// `role` is the authorization column read by _core/trpc.ts. This app uses three
// values: 'user' (customer), 'admin' (catalogue + orders) and 'master' (all
// privileges, including changing other people's roles).
// ─────────────────────────────────────────────────────────────────────────────
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash"), // null for SSO-linked users (future)
  name: text("name"),
  role: text("role").notNull().default("user"), // 'user' | 'admin' | 'master'
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// SYSTEM TABLE — managed by the scaffold, written by server/_core/storage.ts.
export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    size: integer("size").notNull(),
    contentType: text("content_type"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("files_owner_idx").on(t.ownerId), index("files_created_idx").on(t.createdAt)],
);

// ─────────────────────────────────────────────────────────────────────────────
// BUSINESS TABLES
// ─────────────────────────────────────────────────────────────────────────────

/** Configuração interna do app que precisa sobreviver a um deploy. Hoje guarda
 *  o segredo que assina a sessão: assim uma loja recém-publicada funciona sem
 *  exigir JWT_SECRET no painel — o valor é gerado uma vez e fica no banco. */
export const appSecrets = pgTable("app_secrets", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Dados de perfil que não são credenciais. Fica separado de `users` para não
 *  tocar nas colunas de autenticação do scaffold. Nome e e-mail continuam em
 *  `users`. */
export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  phone: text("phone").notNull().default(""),
  document: text("document").notNull().default(""),
  cep: text("cep").notNull().default(""),
  street: text("street").notNull().default(""),
  number: text("number").notNull().default(""),
  complement: text("complement").notNull().default(""),
  district: text("district").notNull().default(""),
  city: text("city").notNull().default(""),
  state: text("state").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Cartões salvos. NUNCA guardamos o número completo nem o CVV: só um rótulo,
 *  a bandeira e os últimos 4 dígitos (além do token, quando um provedor
 *  tokenizar o cartão). Sem provedor configurado o cadastro é apenas uma
 *  referência do cliente — o pagamento continua no checkout hospedado. */
export const savedCards = pgTable(
  "saved_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("manual"), // manual | mercadopago | stripe
    token: text("token").notNull().default(""), // id do cartão no provedor — nunca o PAN
    label: text("label").notNull().default(""),
    brand: text("brand").notNull().default(""),
    last4: text("last4").notNull(),
    expMonth: integer("exp_month"),
    expYear: integer("exp_year"),
    holderName: text("holder_name").notNull().default(""),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("saved_cards_user_idx").on(t.userId),
    index("saved_cards_token_idx").on(t.provider, t.token),
  ],
);

/** Confirmação de e-mail do cadastro. O cadastro já libera o acesso na hora —
 *  esta tabela serve para o cliente confirmar que o endereço é dele e para o
 *  painel mostrar "e-mail confirmado". Guardamos só o HASH do token: o link
 *  enviado por e-mail é a única cópia do valor em texto puro. */
export const emailVerifications = pgTable(
  "email_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("email_verifications_user_idx").on(t.userId),
    index("email_verifications_email_idx").on(t.email),
  ],
);

/** Catálogo. `category` = roupas | calcados · `audience` = feminino | masculino |
 *  infantil | unissex. Preços em centavos (inteiro) — nunca float para dinheiro. */
export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    brand: text("brand").notNull().default("CF Closet"),
    category: text("category").notNull(), // roupas | calcados
    audience: text("audience").notNull(), // feminino | masculino | infantil | unissex
    priceCents: integer("price_cents").notNull(),
    compareAtCents: integer("compare_at_cents"), // preço "de", para o selo de desconto
    stock: integer("stock").notNull().default(0),
    sizes: json("sizes").$type<string[]>().notNull().default([]),
    colors: json("colors").$type<string[]>().notNull().default([]),
    imageUrl: text("image_url").notNull(),
    images: json("images").$type<string[]>().notNull().default([]),
    isNew: boolean("is_new").notNull().default(false),
    isSale: boolean("is_sale").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("products_category_idx").on(t.category, t.audience),
    index("products_created_idx").on(t.createdAt),
    index("products_price_idx").on(t.priceCents),
  ],
);

/** Pedido. Os valores são SEMPRE recalculados no servidor a partir de `products`;
 *  o cliente só envia {productId, qty, size}. */
export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"), // pending|paid|shipped|delivered|cancelled|refunded
    subtotalCents: integer("subtotal_cents").notNull(),
    shippingCents: integer("shipping_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    paymentProvider: text("payment_provider"), // mercadopago | stripe
    paymentRef: text("payment_ref"), // id da sessão/preferência no provedor
    paymentStatus: text("payment_status"), // status cru devolvido pelo provedor
    customerName: text("customer_name").notNull(),
    customerEmail: text("customer_email").notNull(),
    customerPhone: text("customer_phone").notNull().default(""),
    shipCep: text("ship_cep").notNull().default(""),
    shipStreet: text("ship_street").notNull().default(""),
    shipNumber: text("ship_number").notNull().default(""),
    shipComplement: text("ship_complement").notNull().default(""),
    shipDistrict: text("ship_district").notNull().default(""),
    shipCity: text("ship_city").notNull().default(""),
    shipState: text("ship_state").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("orders_user_idx").on(t.userId), index("orders_created_idx").on(t.createdAt)],
);

/** Linhas do pedido — nome/marca/imagem são um SNAPSHOT do momento da compra,
 *  para que o histórico não mude se o produto for editado depois. */
export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    brand: text("brand").notNull().default("CF Closet"),
    imageUrl: text("image_url").notNull().default(""),
    size: text("size").notNull().default(""),
    unitPriceCents: integer("unit_price_cents").notNull(),
    qty: integer("qty").notNull(),
  },
  (t) => [index("order_items_order_idx").on(t.orderId)],
);

/** Trilha de auditoria de tudo que o provedor de pagamento respondeu. Serve para
 *  investigar uma cobrança e para não aplicar duas vezes o mesmo evento. */
export const paymentEvents = pgTable(
  "payment_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    kind: text("kind").notNull(), // checkout_created | verified | refunded | error
    externalId: text("external_id"),
    detail: text("detail").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("payment_events_order_idx").on(t.orderId)],
);
