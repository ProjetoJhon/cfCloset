// ── AGENT-OWNED: tRPC API surface ────────────────────────────────────────────
// Camadas de acesso:
//   publicProcedure    — catálogo, cadastro, login, webhooks de pagamento
//   protectedProcedure — carrinho/checkout, meus pedidos, meu perfil
//   staffProcedure     — admin e master: catálogo (incluir/editar/excluir) + todos os pedidos
//   masterProcedure    — só master: gestão de papéis
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { compare, hash } from "bcryptjs";
import {
  router,
  middleware,
  publicProcedure as basePublicProcedure,
  protectedProcedure as baseProtectedProcedure,
} from "./_core/trpc.js";
import { env } from "./_core/env.js";
import { authProvider, registerLocalUser, AuthError, EmailTakenError } from "./_core/auth.js";
import { storageCommit, storageDeleteOwned, storageListByOwner, storagePutUrl, StorageError } from "./_core/storage.js";
import * as q from "./db.js";
import type { NewOrderItem, Product } from "./db.js";
import type { SessionUser } from "../shared/types.js";
import { paymentsRouter } from "./payments-router.js";
import {
  configuredProviders,
  createMercadoPagoCheckout,
  createStripeCheckout,
  findMercadoPagoPaymentByExternalReference,
  fetchStripeSession,
  shippingFor,
} from "./services/payments.js";
import { emailProvider, sendWelcomeEmail, STORE_INSTAGRAM } from "./services/email.js";

// ── erros amigáveis ─────────────────────────────────────────────────────────
// Toda falha inesperada (banco fora do ar, migration faltando, bug) vira uma
// mensagem em português com o próximo passo — nunca o SQL cru. O detalhe
// técnico continua no log do servidor.
const UNEXPECTED_MESSAGE =
  "Não foi possível concluir esta ação agora. Tente novamente em alguns instantes. " +
  `Se o problema continuar, fale com a loja pelo Instagram ${STORE_INSTAGRAM}.`;

const friendlyErrors = middleware(async ({ next }) => {
  try {
    return await next();
  } catch (e) {
    if (e instanceof TRPCError) throw e;
    // eslint-disable-next-line no-console
    console.error("[api] erro inesperado", e);
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: UNEXPECTED_MESSAGE, cause: e });
  }
});

// Envolve TODOS os procedimentos do app. `_core` mantém o piso para quem
// esquecer de traduzir; aqui a mensagem já sai pronta para o cliente.
const publicProcedure = basePublicProcedure.use(friendlyErrors);
const protectedProcedure = baseProtectedProcedure.use(friendlyErrors);

/** Detecta falha de conexão/estrutura do Postgres atravessando o wrapper do
 *  Drizzle, para explicar o que aconteceu em vez de "erro inesperado". */
function isConnectionError(e: unknown): boolean {
  const seen = new Set<unknown>();
  for (let err: unknown = e; err && typeof err === "object" && !seen.has(err); ) {
    seen.add(err);
    const { code, message, cause } = err as Record<string, unknown>;
    const text = typeof message === "string" ? message : "";
    if (
      ["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "EHOSTUNREACH", "08001", "08006", "57P01"].includes(
        String(code),
      ) ||
      /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|connection terminated|connect ECONN|banco de dados|database .* does not exist/i.test(
        text,
      )
    ) {
      return true;
    }
    err = cause;
  }
  return false;
}

function dbUnavailable(action: string): string {
  return (
    `Não foi possível ${action} porque o banco de dados não respondeu. ` +
    "Verifique a conexão e tente novamente em alguns instantes. " +
    `Se o problema continuar, fale com a loja pelo Instagram ${STORE_INSTAGRAM}.`
  );
}

interface WelcomeEmailStatus {
  sent: boolean;
  provider: string;
  /** Só em desenvolvimento: permite testar o link sem provedor de e-mail. */
  previewUrl?: string;
}

/** Cria o token de confirmação e tenta enviar o e-mail de boas-vindas. O
 *  cadastro NUNCA falha por causa do e-mail: a conta já está liberada. */
async function sendWelcomeFor(
  requestUrl: string,
  origin: string | undefined,
  user: { id: string; email: string; name: string | null },
  fallbackName?: string,
): Promise<WelcomeEmailStatus> {
  try {
    const base = publicBaseUrl(requestUrl, origin ?? "");
    const { token } = await q.createEmailVerification(user.id, user.email);
    const verifyUrl = `${base}/verificar-email?token=${encodeURIComponent(token)}`;
    const result = await sendWelcomeEmail({
      to: user.email,
      name: user.name ?? fallbackName ?? "cliente",
      verifyUrl,
      logoUrl: `${base}/products/logo-nova.png`,
      storeUrl: `${base}/`,
    });
    if (!result.sent) {
      // eslint-disable-next-line no-console
      console.warn(
        `[cadastro] e-mail de boas-vindas não enviado para ${user.email} (${result.error ?? "motivo desconhecido"}). ` +
          `Link de confirmação: ${verifyUrl}`,
      );
    }
    return {
      sent: result.sent,
      provider: result.provider,
      ...(env.isProd ? {} : { previewUrl: verifyUrl }),
    };
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("[cadastro] falha ao preparar o e-mail de boas-vindas", e);
    return { sent: false, provider: emailProvider() };
  }
}

// ── níveis de acesso ────────────────────────────────────────────────────────

/** admin OU master. `_core` só conhece 'admin', então o master é aceito aqui. */
const staffProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.user.role !== "admin" && ctx.user.role !== "master") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Acesso restrito à equipe da loja." });
  }
  return next({ ctx });
});

const masterProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.user.role !== "master") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Ação exclusiva do usuário master." });
  }
  return next({ ctx });
});

// ── auth ────────────────────────────────────────────────────────────────────

const authRouter = router({
  me: publicProcedure.query(({ ctx }) => ctx.user),

  signup: publicProcedure
    .input(
      z.object({
        email: z.email("Informe um e-mail válido, como nome@exemplo.com."),
        password: z
          .string()
          .min(
            8,
            "A senha precisa ter ao menos 8 caracteres. Use uma combinação de letras e números.",
          ),
        name: z
          .string()
          .trim()
          .min(2, "Informe seu nome (pelo menos 2 letras).")
          .max(80, "O nome pode ter no máximo 80 caracteres.")
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let user: SessionUser;
      try {
        user = await registerLocalUser(
          input.email,
          input.password,
          input.name ?? input.email.split("@")[0],
        );
      } catch (e: unknown) {
        if (e instanceof EmailTakenError) {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "Este e-mail já tem conta na CF Closet. Use a opção \"Entrar\" com a senha cadastrada. " +
              `Se você não lembra a senha, fale com a loja pelo Instagram ${STORE_INSTAGRAM}.`,
          });
        }
        if (isConnectionError(e)) {
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: dbUnavailable("criar sua conta"),
            cause: e,
          });
        }
        throw e;
      }

      try {
        await authProvider().login(ctx.c, input.email, input.password);
      } catch (e) {
        // O insert já foi confirmado; se a sessão não pôde ser criada, remove a
        // conta para o e-mail não ficar preso (era o bug: 500 DEPOIS do insert).
        await q.deleteUserById(user.id).catch(() => undefined);
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message:
            "Sua conta não foi criada porque a sessão não pôde ser iniciada. " +
            "Nenhuma cobrança ou cadastro ficou pela metade. Tente novamente; " +
            `se o erro continuar, fale com a loja pelo Instagram ${STORE_INSTAGRAM}.`,
          cause: e,
        });
      }

      const promoted = await q.promoteSoloUserToMaster(user.id);
      const finalUser = promoted
        ? { ...user, role: promoted.role as typeof user.role, name: promoted.name ?? user.name }
        : user;

      // A conta já está liberada. O e-mail de boas-vindas traz o link de
      // confirmação; se o provedor não estiver configurado, o cadastro segue.
      const welcomeEmail = await sendWelcomeFor(
        ctx.c.req.url,
        ctx.c.req.header("origin"),
        finalUser,
        input.name,
      );
      return { ...finalUser, welcomeEmail };
    }),

  login: publicProcedure
    .input(z.object({ email: z.email("Informe um e-mail válido."), password: z.string().min(1, "Informe sua senha.") }))
    .mutation(async ({ ctx, input }) => {
      let user: SessionUser;
      try {
        user = await authProvider().login(ctx.c, input.email, input.password);
      } catch (e) {
        if (e instanceof AuthError) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message:
              "E-mail ou senha incorretos. Confira se digitou o mesmo e-mail do cadastro e tente novamente. " +
              `Se você esqueceu a senha, fale com a loja pelo Instagram ${STORE_INSTAGRAM}.`,
          });
        }
        if (isConnectionError(e)) {
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: dbUnavailable("entrar na sua conta"),
            cause: e,
          });
        }
        throw e;
      }

      // Loja recém-criada: se esta é a única conta e ainda não há master, ela
      // assume o papel — inclusive uma conta criada antes desta correção.
      const promoted = await q.promoteSoloUserToMaster(user.id);
      return promoted
        ? { ...user, role: promoted.role as typeof user.role, name: promoted.name ?? user.name }
        : user;
    }),

  /** Confirma o e-mail pelo token do link. Público: o link chega no e-mail e
   *  pode ser aberto em outro navegador, sem sessão. */
  verifyEmail: publicProcedure
    .input(z.object({ token: z.string().trim().min(10, "O link de confirmação está incompleto. Copie o endereço inteiro do e-mail.") }))
    .mutation(async ({ input }) => {
      const result = await q.consumeEmailVerification(input.token);
      if (result.status === "not_found") {
        throw new TRPCError({
          code: "NOT_FOUND",
          message:
            "Link de confirmação inválido. Confira se copiou o endereço completo do e-mail. " +
            "Se o link estiver quebrado, entre na sua conta e peça um novo e-mail de confirmação.",
        });
      }
      if (result.status === "expired") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Este link de confirmação expirou (vale por 48 horas). " +
            "Entre na sua conta e use o botão \"Reenviar e-mail de confirmação\" para receber um novo link.",
        });
      }
      return {
        status: result.status,
        email: result.email,
        message:
          result.status === "already"
            ? "Este e-mail já estava confirmado. Sua conta continua liberada."
            : "E-mail confirmado! Sua conta já está liberada para comprar.",
      };
    }),

  /** Situação do e-mail da conta logada. */
  emailStatus: protectedProcedure.query(async ({ ctx }) => {
    const status = await q.getEmailVerificationStatus(ctx.user.id);
    return { ...status, email: ctx.user.email };
  }),

  /** Reenvia o link de confirmação para quem está logado. */
  resendVerification: protectedProcedure.mutation(async ({ ctx }) => {
    const welcome = await sendWelcomeFor(
      ctx.c.req.url,
      ctx.c.req.header("origin"),
      ctx.user,
      ctx.user.name ?? undefined,
    );
    return {
      sent: welcome.sent,
      provider: welcome.provider,
      previewUrl: welcome.previewUrl,
      message: welcome.sent
        ? `Enviamos um novo link de confirmação para ${ctx.user.email}. Confira também a caixa de spam.`
        : "Sua conta continua liberada, mas não foi possível enviar o e-mail agora. " +
          `Se o problema continuar, fale com a loja pelo Instagram ${STORE_INSTAGRAM}.`,
    };
  }),

  changePassword: protectedProcedure
    .input(
      z.object({
        currentPassword: z.string().min(1, "Informe a senha atual."),
        newPassword: z.string().min(8, "A nova senha precisa ter ao menos 8 caracteres."),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.currentPassword === input.newPassword) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "A nova senha precisa ser diferente da atual.",
        });
      }
      const current = await q.getUserPasswordHash(ctx.user.id);
      if (!current) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Esta conta não usa senha. Fale com a loja.",
        });
      }
      const ok = await compare(input.currentPassword, current);
      if (!ok) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Senha atual incorreta." });
      }
      await q.setUserPasswordHash(ctx.user.id, await hash(input.newPassword, 10));
      return { ok: true };
    }),

  logout: publicProcedure.mutation(async ({ ctx }) => {
    await authProvider().logout(ctx.c);
    return { ok: true };
  }),
});

// ── perfil do cliente ───────────────────────────────────────────────────────

const profileFields = {
  phone: z.string().trim().max(20, "Telefone muito longo."),
  document: z.string().trim().max(20, "Documento muito longo."),
  cep: z.string().trim().max(9, "CEP inválido."),
  street: z.string().trim().max(120),
  number: z.string().trim().max(20),
  complement: z.string().trim().max(80),
  district: z.string().trim().max(80),
  city: z.string().trim().max(80),
  state: z.string().trim().max(2, "Use a sigla do estado (ex.: SP)."),
};

const profileRouter = router({
  get: protectedProcedure.query(({ ctx }) => q.getProfile(ctx.user.id)),

  update: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Informe seu nome.").max(80),
        ...profileFields,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const updated = await q.updateProfile(ctx.user.id, {
        ...input,
        state: input.state.toUpperCase(),
      });
      if (!updated) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Conta não encontrada." });
      }
      return updated;
    }),
});

// ── cartões salvos ──────────────────────────────────────────────────────────

const cardSchema = z.object({
  label: z.string().trim().min(1, "Dê um nome ao cartão.").max(40),
  brand: z.string().trim().min(1, "Informe a bandeira.").max(20),
  last4: z.string().regex(/^\d{4}$/, "Informe apenas os 4 últimos dígitos."),
  expMonth: z.number().int().min(1, "Mês inválido.").max(12, "Mês inválido."),
  expYear: z
    .number()
    .int()
    .min(new Date().getFullYear(), "Ano inválido.")
    .max(new Date().getFullYear() + 20, "Ano inválido."),
  holderName: z.string().trim().min(2, "Informe o nome impresso.").max(80),
});

const cardsRouter = router({
  list: protectedProcedure.query(({ ctx }) => q.listSavedCards(ctx.user.id)),

  create: protectedProcedure.input(cardSchema).mutation(async ({ ctx, input }) => {
    const card = await q.createSavedCard(ctx.user.id, input);
    if (!card) {
      throw new TRPCError({
        code: "SERVICE_UNAVAILABLE",
        message:
          "Não foi possível salvar o cartão agora. Confira os dados e tente novamente em alguns instantes. " +
          `Se o problema continuar, fale com a loja pelo Instagram ${STORE_INSTAGRAM}.`,
      });
    }
    return card;
  }),

  remove: protectedProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    const removed = await q.deleteSavedCard(ctx.user.id, input.id);
    if (!removed) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Cartão não encontrado." });
    }
    return { ok: true };
  }),

  setDefault: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const ok = await q.setDefaultSavedCard(ctx.user.id, input.id);
      if (!ok) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Cartão não encontrado." });
      }
      return { ok: true };
    }),
});

// ── catálogo (público) ──────────────────────────────────────────────────────

const sortSchema = z.enum(["recent", "price_asc", "price_desc"]).default("recent");

const catalogFilterSchema = z.object({
  category: z.enum(["roupas", "calcados"]).optional(),
  audience: z.enum(["feminino", "masculino", "infantil", "unissex"]).optional(),
  onlyNew: z.boolean().optional(),
  onlySale: z.boolean().optional(),
  search: z.string().trim().max(80).optional(),
  sort: sortSchema,
  limit: z.number().int().min(1).max(120).optional(),
  offset: z.number().int().min(0).optional(),
});

const catalogRouter = router({
  list: publicProcedure.input(catalogFilterSchema).query(({ input }) => q.listProducts(input)),

  count: publicProcedure.input(catalogFilterSchema).query(({ input }) => q.countProducts(input)),

  bySlug: publicProcedure.input(z.object({ slug: z.string().min(1) })).query(async ({ input }) => {
    const product = await q.getProductBySlug(input.slug);
    if (!product || !product.isActive) throw new TRPCError({ code: "NOT_FOUND", message: "Produto não encontrado." });
    const related = await q.listRelated(product, 4);
    return { product, related };
  }),

  /** Resolve o carrinho do navegador (só ids + qty) em linhas com preço do banco.
   *  É a ÚNICA fonte de preço usada pelo carrinho e pelo checkout. */
  resolveCart: publicProcedure
    .input(z.object({ items: z.array(z.object({ productId: z.uuid(), qty: z.number().int().min(1).max(20), size: z.string().max(20).optional() })).max(50) }))
    .query(async ({ input }) => {
      const ids = [...new Set(input.items.map((i) => i.productId))];
      const rows = await q.getProductsByIds(ids);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const lines = input.items.flatMap((i) => {
        const p = byId.get(i.productId);
        if (!p || !p.isActive) return [];
        return [{
          productId: p.id,
          slug: p.slug,
          name: p.name,
          brand: p.brand,
          imageUrl: p.imageUrl,
          size: i.size ?? "",
          qty: i.qty,
          unitPriceCents: p.priceCents,
          lineTotalCents: p.priceCents * i.qty,
          stock: p.stock,
        }];
      });
      const subtotalCents = lines.reduce((s, l) => s + l.lineTotalCents, 0);
      const shippingCents = shippingFor(subtotalCents);
      return { lines, subtotalCents, shippingCents, totalCents: subtotalCents + shippingCents };
    }),
});

// ── pedidos (cliente) ───────────────────────────────────────────────────────

/**
 * Converte o carrinho enviado pelo navegador em linhas de pedido.
 *
 * Duas regras importantes:
 *  1. o estoque é validado pela soma de TODAS as linhas do mesmo produto
 *     (o cliente pode mandar o mesmo produto duas vezes, em tamanhos iguais ou
 *     diferentes — validar linha a linha deixaria passar `10 + 10` com estoque 10);
 *  2. linhas idênticas (mesmo produto + tamanho) são fundidas, para o pedido não
 *     nascer com duplicatas que confundem a baixa de estoque.
 */
export function buildCheckoutLines(
  items: { productId: string; qty: number; size?: string }[],
  productsById: Map<string, Product>,
): NewOrderItem[] {
  const requestedByProduct = new Map<string, number>();
  for (const item of items) {
    const product = productsById.get(item.productId);
    if (!product || !product.isActive) continue;
    requestedByProduct.set(product.id, (requestedByProduct.get(product.id) ?? 0) + item.qty);
  }

  for (const [productId, qty] of requestedByProduct) {
    const product = productsById.get(productId)!;
    if (product.stock < qty) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Estoque insuficiente para "${product.name}". Disponível: ${product.stock}.`,
      });
    }
  }

  const merged = new Map<string, NewOrderItem>();
  for (const item of items) {
    const product = productsById.get(item.productId);
    if (!product || !product.isActive) continue;

    const size = item.size ?? "";
    const key = `${product.id}\u0000${size}`;
    const existing = merged.get(key);
    if (existing) {
      existing.qty += item.qty;
      continue;
    }
    merged.set(key, {
      productId: product.id,
      name: product.name,
      brand: product.brand,
      imageUrl: product.imageUrl,
      size,
      unitPriceCents: product.priceCents,
      qty: item.qty,
    });
  }
  return [...merged.values()];
}

/**
 * Origem usada nos retornos do checkout. Em produção é a origem da própria
 * requisição (ou APP_URL); em dev aceita localhost:3000, que é diferente da
 * porta da API. Um `origin` arbitrário enviado pelo cliente NÃO é aceito, para
 * não transformar o checkout em open redirect nem mandar o webhook do provedor
 * para um host controlado por terceiros.
 */
export function publicBaseUrl(requestUrl: string, requestedOrigin: string): string {
  const configured = (process.env.APP_URL ?? "").replace(/\/$/, "");
  if (configured) return configured;

  const request = new URL(requestUrl);
  try {
    const requested = new URL(requestedOrigin);
    const isLocal = requested.hostname === "localhost" || requested.hostname === "127.0.0.1";
    if (isLocal || requested.origin === request.origin) return requested.origin;
  } catch {
    // valor inválido: cai na origem da requisição
  }
  return request.origin;
}

const checkoutSchema = z.object({
  items: z
    .array(z.object({ productId: z.uuid(), qty: z.number().int().min(1).max(20), size: z.string().max(20).optional() }))
    .min(1, "Seu carrinho está vazio.")
    .max(50),
  customer: z.object({
    name: z.string().min(2, "Informe o nome completo."),
    email: z.email(),
    phone: z.string().min(8, "Informe um telefone."),
  }),
  shipping: z.object({
    cep: z.string().min(8, "Informe o CEP."),
    street: z.string().min(2, "Informe a rua."),
    number: z.string().min(1, "Informe o número."),
    complement: z.string().optional(),
    district: z.string().min(2, "Informe o bairro."),
    city: z.string().min(2, "Informe a cidade."),
    state: z.string().length(2, "Use a sigla do estado (ex: SP)."),
  }),
  provider: z.enum(["mercadopago", "stripe"]),
  // Opcional: um cliente antigo/cacheado pode não enviar. O servidor nunca
  // confia nesse valor de qualquer forma (ver publicBaseUrl).
  origin: z.string().url().optional(),
});

const ordersRouter = router({
  /** Cria o pedido com valores recalculados no servidor e devolve a URL do
   *  checkout hospedado. Nada de preço vindo do cliente. */
  checkout: protectedProcedure.input(checkoutSchema).mutation(async ({ ctx, input }) => {
    const ids = [...new Set(input.items.map((i) => i.productId))];
    const rows = await q.getProductsByIds(ids);
    const byId = new Map(rows.map((r) => [r.id, r]));

    const lines = buildCheckoutLines(input.items, byId);

    if (lines.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Nenhum item válido no carrinho." });

    const subtotalCents = lines.reduce((s, l) => s + l.unitPriceCents * l.qty, 0);
    const shippingCents = shippingFor(subtotalCents);
    const totalCents = subtotalCents + shippingCents;

    const order = await q.createOrder({
      userId: ctx.user.id,
      subtotalCents,
      shippingCents,
      totalCents,
      customerName: input.customer.name,
      customerEmail: input.customer.email,
      customerPhone: input.customer.phone,
      shipCep: input.shipping.cep,
      shipStreet: input.shipping.street,
      shipNumber: input.shipping.number,
      shipComplement: input.shipping.complement ?? "",
      shipDistrict: input.shipping.district,
      shipCity: input.shipping.city,
      shipState: input.shipping.state.toUpperCase(),
      items: lines,
    });

    const base = publicBaseUrl(ctx.c.req.url, input.origin ?? "");
    // O webhook precisa voltar para ESTE servidor, nunca para a origem que o
    // cliente enviou no corpo.
    const serverBase = (process.env.APP_URL ?? "").replace(/\/$/, "") || new URL(ctx.c.req.url).origin;
    const req = {
      orderId: order.id,
      lines: lines.map((l) => ({ name: `${l.name}${l.size ? ` (${l.size})` : ""}`, qty: l.qty, unitPriceCents: l.unitPriceCents })),
      shippingCents,
      payerEmail: input.customer.email,
      successUrl: `${base}/pedido/${order.id}?status=retorno`,
      cancelUrl: `${base}/pedido/${order.id}?status=cancelado`,
      notificationUrl: `${serverBase}/api/payments/webhook/${input.provider}`,
    };

    try {
      const result =
        input.provider === "mercadopago"
          ? await createMercadoPagoCheckout(req)
          : await createStripeCheckout(req);
      await q.attachPaymentRef(order.id, result.provider, result.ref);
      await q.logPaymentEvent({
        orderId: order.id,
        provider: result.provider,
        kind: "checkout_created",
        externalId: result.ref,
      });
      return { orderId: order.id, redirectUrl: result.redirectUrl, provider: result.provider };
    } catch (e) {
      await q.logPaymentEvent({
        orderId: order.id,
        provider: input.provider,
        kind: "error",
        detail: e instanceof Error ? e.message.slice(0, 500) : "erro desconhecido",
      });
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message:
          "Não foi possível abrir o pagamento agora. Seu pedido foi registrado como pendente — tente novamente em instantes.",
      });
    }
  }),

  /** Provedores realmente configurados (chave presente no servidor). */
  paymentMethods: publicProcedure.query(() => {
    const list = configuredProviders();
    return {
      providers: list,
      configured: list.length > 0,
    };
  }),

  mine: protectedProcedure.query(({ ctx }) => q.listOrdersByUser(ctx.user.id)),

  byId: protectedProcedure.input(z.object({ id: z.uuid() })).query(async ({ ctx, input }) => {
    const order = await q.getOrderWithItems(input.id);
    if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
    const isStaff = ctx.user.role === "admin" || ctx.user.role === "master";
    if (order.userId !== ctx.user.id && !isStaff) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Este pedido não é seu." });
    }
    return order;
  }),

  /** Reconciliação: ao voltar do provedor, confirma o pagamento na API. Isso
   *  cobre o caso do webhook atrasar — e nunca confia no parâmetro da URL. */
  syncPayment: protectedProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    const order = await q.getOrderWithItems(input.id);
    if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
    if (order.userId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
    if (order.status !== "pending" || !order.paymentRef || !order.paymentProvider) return order;

    try {
      if (order.paymentProvider === "stripe") {
        const s = await fetchStripeSession(order.paymentRef);
        if (s.payment_status === "paid") {
          const paid = await q.markOrderPaid({
            id: order.id,
            provider: "stripe",
            paymentRef: s.id,
            paymentStatus: s.payment_status,
          });
          if (paid) await q.decrementStock(order.items.map((i) => ({ productId: i.productId, qty: i.qty })));
        }
      } else if (order.paymentProvider === "mercadopago") {
        // `paymentRef` é o id da PREFERÊNCIA; o pagamento tem outro id. Buscar
        // pela referência externa (o id do pedido) é o que funciona.
        const p = await findMercadoPagoPaymentByExternalReference(order.id);
        if (p?.status === "approved") {
          const paid = await q.markOrderPaid({
            id: order.id,
            provider: "mercadopago",
            paymentRef: String(p.id),
            paymentStatus: p.status,
          });
          if (paid) await q.decrementStock(order.items.map((i) => ({ productId: i.productId, qty: i.qty })));
        }
      }
    } catch {
      // Falha de rede na reconciliação não é erro do usuário: o webhook ainda
      // pode chegar. Devolve o pedido como está.
    }
    return (await q.getOrderWithItems(order.id)) ?? order;
  }),
});

// ── admin: catálogo e pedidos ───────────────────────────────────────────────

const productInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Informe o nome do produto (pelo menos 2 letras).")
    .max(120, "O nome pode ter no máximo 120 caracteres."),
  slug: z
    .string()
    .trim()
    .min(2, "Informe o endereço do produto (slug).")
    .max(90, "O slug pode ter no máximo 90 caracteres.")
    .regex(
      /^[a-z0-9-]+$/,
      "O slug aceita apenas letras minúsculas, números e hífen. Ex.: calca-jeans-wide-leg.",
    ),
  description: z.string().max(4000, "A descrição pode ter no máximo 4000 caracteres.").default(""),
  brand: z.string().trim().min(1, "Informe a marca da peça.").default("CF Closet"),
  category: z.enum(["roupas", "calcados"], { message: "Escolha a categoria: roupas ou calçados." }),
  audience: z.enum(["feminino", "masculino", "infantil", "unissex"], {
    message: "Escolha o público: feminino, masculino, infantil ou unissex.",
  }),
  priceCents: z
    .number({ message: "Informe o preço em centavos, sem vírgula." })
    .int("O preço precisa ser um número inteiro em centavos.")
    .min(1, "O preço precisa ser maior que zero. Ex.: R$ 199,00 = 19900 centavos."),
  compareAtCents: z
    .number({ message: "Informe o preço \"de\" em centavos." })
    .int("O preço \"de\" precisa ser um número inteiro em centavos.")
    .min(1, "O preço \"de\" precisa ser maior que zero ou ficar em branco.")
    .nullable()
    .optional(),
  stock: z
    .number({ message: "Informe o estoque." })
    .int("O estoque precisa ser um número inteiro.")
    .min(0, "O estoque não pode ser negativo."),
  sizes: z.array(z.string().trim().max(10)).max(20, "Informe no máximo 20 tamanhos.").default([]),
  colors: z.array(z.string().trim().max(30)).max(20, "Informe no máximo 20 cores.").default([]),
  imageUrl: z
    .string()
    .trim()
    .min(1, "Informe a imagem principal. Use /products/arquivo.jpg ou uma URL https:// completa."),
  images: z.array(z.string()).max(8, "Informe no máximo 8 imagens.").default([]),
  isNew: z.boolean().default(false),
  isSale: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

/** Preço "de" riscado precisa ser MAIOR que o preço atual; igual ou menor
 *  confunde o cliente e o selo de desconto. */
function assertProductPrices(input: { priceCents?: number; compareAtCents?: number | null }) {
  if (
    typeof input.priceCents === "number" &&
    typeof input.compareAtCents === "number" &&
    input.compareAtCents > 0 &&
    input.compareAtCents <= input.priceCents
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "O preço \"de\" (riscado) precisa ser maior que o preço atual. " +
        "Ex.: preço atual R$ 199,00 e preço \"de\" R$ 259,00. Se não houver desconto, deixe o preço \"de\" em branco.",
    });
  }
}

function duplicateSlugMessage(slug?: string): string {
  return (
    `Já existe um produto com o endereço (slug)${slug ? ` "${slug}"` : ""}. ` +
    "Escolha outro slug para não misturar as peças — por exemplo, acrescente a cor ou o modelo: " +
    "\"calca-jeans-wide-leg-azul\"."
  );
}

const adminRouter = router({
  stats: staffProcedure.query(() => q.adminStats()),

  products: staffProcedure.query(() => q.listAllProductsAdmin()),

  createProduct: staffProcedure.input(productInputSchema).mutation(async ({ input }) => {
    assertProductPrices(input);
    try {
      return await q.createProduct({ ...input, compareAtCents: input.compareAtCents ?? null });
    } catch (e) {
      if (isUnique(e)) throw new TRPCError({ code: "CONFLICT", message: duplicateSlugMessage(input.slug) });
      if (isConnectionError(e)) {
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message: dbUnavailable("salvar o produto"),
          cause: e,
        });
      }
      throw e;
    }
  }),

  updateProduct: staffProcedure
    .input(productInputSchema.partial().extend({ id: z.uuid() }))
    .mutation(async ({ input }) => {
      const { id, ...rest } = input;
      assertProductPrices(rest);
      try {
        const row = await q.updateProduct(id, rest);
        if (!row) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message:
              "Produto não encontrado. Ele pode ter sido excluído em outra aba — atualize a lista e tente de novo.",
          });
        }
        return row;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        if (isUnique(e)) throw new TRPCError({ code: "CONFLICT", message: duplicateSlugMessage(rest.slug) });
        if (isConnectionError(e)) {
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: dbUnavailable("salvar as alterações do produto"),
            cause: e,
          });
        }
        throw e;
      }
    }),

  deleteProduct: staffProcedure.input(z.object({ id: z.uuid("Selecione um produto válido para excluir.") })).mutation(async ({ input }) => {
    try {
      const row = await q.deleteProduct(input.id);
      if (!row) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Produto não encontrado. Ele pode já ter sido excluído — atualize a lista.",
        });
      }
      return { ok: true };
    } catch (e) {
      if (e instanceof TRPCError) throw e;
      if (isConnectionError(e)) {
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message: dbUnavailable("excluir o produto"),
          cause: e,
        });
      }
      throw e;
    }
  }),

  deleteProducts: staffProcedure
    .input(
      z.object({
        ids: z
          .array(z.uuid("Um dos itens selecionados é inválido. Atualize a lista e selecione novamente."))
          .min(1, "Selecione ao menos um item para excluir.")
          .max(100, "Exclua no máximo 100 itens por vez."),
      }),
    )
    .mutation(async ({ input }) => {
      try {
        const result = await q.deleteProducts(input.ids);
        if (result.deleted === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message:
              "Nenhum dos itens selecionados foi encontrado. Atualize a lista e selecione novamente.",
          });
        }
        return result;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        if (isConnectionError(e)) {
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: dbUnavailable("excluir os itens selecionados"),
            cause: e,
          });
        }
        throw e;
      }
    }),

  orders: staffProcedure.query(() => q.listAllOrders()),

  setOrderStatus: staffProcedure
    .input(z.object({ id: z.uuid(), status: z.enum(["pending", "paid", "shipped", "delivered", "cancelled", "refunded"]) }))
    .mutation(async ({ input }) => {
      const row = await q.setOrderStatus(input.id, input.status);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
      return row;
    }),

  users: masterProcedure.query(() => q.listUsers()),

  setUserRole: masterProcedure
    .input(z.object({ id: z.uuid(), role: z.enum(["user", "admin", "master"]) }))
    .mutation(async ({ ctx, input }) => {
      if (input.id === ctx.user.id) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Você não pode alterar o seu próprio papel." });
      }
      const row = await q.setUserRole(input.id, input.role);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado." });
      return { ok: true };
    }),
});

function isUnique(e: unknown): boolean {
  const seen = new Set<unknown>();
  for (let err: unknown = e; err && typeof err === "object" && !seen.has(err); ) {
    seen.add(err);
    const { code, message, cause } = err as Record<string, unknown>;
    if (String(code) === "23505") return true;
    if (typeof message === "string" && /duplicate key value/i.test(message)) return true;
    err = cause;
  }
  return false;
}

// ── arquivos (upload de imagem de produto) ──────────────────────────────────

const filesRouter = router({
  uploadUrl: staffProcedure
    .input(z.object({ name: z.string().min(1), contentType: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const key = `${crypto.randomUUID()}-${sanitizeBasename(input.name)}`;
      try {
        const { uploadUrl, publicPath } = await storagePutUrl(key, input.contentType, { ownerId: ctx.user.id });
        return { key, uploadUrl, publicPath };
      } catch (e) {
        if (e instanceof StorageError && e.code === "failed") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Formato de imagem não aceito. Use JPG, PNG, WEBP ou AVIF." });
        }
        throw e;
      }
    }),

  commit: staffProcedure
    .input(z.object({ key: z.string().min(1), name: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await storageCommit(input.key, { ownerId: ctx.user.id, name: input.name });
      } catch (e) {
        if (e instanceof StorageError && e.code === "not_found") {
          throw new TRPCError({ code: "NOT_FOUND", message: "Upload não encontrado — o envio terminou?" });
        }
        throw e;
      }
    }),

  list: staffProcedure.query(({ ctx }) => storageListByOwner(ctx.user.id)),

  remove: staffProcedure.input(z.object({ key: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    try {
      return await storageDeleteOwned(ctx.user.id, input.key);
    } catch (e) {
      if (e instanceof StorageError && e.code === "forbidden") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Chave inválida." });
      }
      throw e;
    }
  }),
});

export function sanitizeBasename(name: string): string {
  const last = name.split(/[/\\]/).pop() ?? "";
  const dot = last.lastIndexOf(".");
  const rawStem = dot > 0 ? last.slice(0, dot) : last;
  const rawExt = dot > 0 ? last.slice(dot + 1) : "";
  const stem = rawStem.replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+/, "") || "upload";
  const ext = rawExt.replace(/[^A-Za-z0-9]/g, "").slice(0, 10);
  return ext ? `${stem}.${ext}` : stem;
}

// Cria/promove a conta master no boot (idempotente, silencioso sem env).
// Fica em server/_core/index.ts (servidor) e api/handler.ts (Vercel), NÃO no
// import do router: importar o router em um teste não deve abrir conexão.

export const appRouter = router({
  auth: authRouter,
  profile: profileRouter,
  cards: cardsRouter,
  catalog: catalogRouter,
  orders: ordersRouter,
  admin: adminRouter,
  files: filesRouter,
  payments: paymentsRouter,
});

export type AppRouter = typeof appRouter;
