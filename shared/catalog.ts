// Constantes e helpers compartilhados entre cliente e servidor.

export const BRAND = {
  name: "CF Closet",
  tagline: "Vista-se de poder e elegância",
  instagram: "https://www.instagram.com/use.cfcloset_",
  handle: "@use.cfcloset_",
  email: "contato@cfcloset.com.br",
  whatsapp: "https://wa.me/5511999999999",
} as const;

export const CATEGORIES = [
  { slug: "feminino-roupas", label: "Roupas Feminino", category: "roupas", audience: "feminino" },
  { slug: "masculino-roupas", label: "Roupas Masculino", category: "roupas", audience: "masculino" },
  { slug: "feminino-calcados", label: "Calçados Feminino", category: "calcados", audience: "feminino" },
  { slug: "masculino-calcados", label: "Calçados Masculino", category: "calcados", audience: "masculino" },
  { slug: "infantil", label: "Infantil", category: undefined, audience: "infantil" },
  { slug: "novidades", label: "Novidades", onlyNew: true },
  { slug: "promocoes", label: "Promoções", onlySale: true },
] as const;

export type CategorySlug = (typeof CATEGORIES)[number]["slug"];

export function categoryBySlug(slug: string) {
  return CATEGORIES.find((c) => c.slug === slug) ?? null;
}

export const SORT_OPTIONS = [
  { value: "recent", label: "Mais recente" },
  { value: "price_asc", label: "Menor preço" },
  { value: "price_desc", label: "Maior preço" },
] as const;

export type SortValue = (typeof SORT_OPTIONS)[number]["value"];

/** Formata centavos em reais. Intl com pt-BR, sem depender de locale do host. */
export function brl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
  });
}

/** Percentual de desconto arredondado, ou null quando não há "de/por". */
export function discountPct(priceCents: number, compareAtCents: number | null | undefined): number | null {
  if (!compareAtCents || compareAtCents <= priceCents) return null;
  return Math.round(((compareAtCents - priceCents) / compareAtCents) * 100);
}

export const ORDER_STATUS_LABEL: Record<string, string> = {
  pending: "Aguardando pagamento",
  paid: "Pago",
  shipped: "Enviado",
  delivered: "Entregue",
  cancelled: "Cancelado",
  refunded: "Reembolsado",
};

export const AUDIENCE_LABEL: Record<string, string> = {
  feminino: "Feminino",
  masculino: "Masculino",
  infantil: "Infantil",
  unissex: "Unissex",
};

export const CATEGORY_LABEL: Record<string, string> = {
  roupas: "Roupas",
  calcados: "Calçados",
};
