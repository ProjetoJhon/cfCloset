// ── Seed do catálogo ────────────────────────────────────────────────────────
// Produtos montados a partir das fotos reais do perfil @use.cfcloset_.
// Roda com: pnpm exec tsx scripts/seed.ts
//
// `--if-empty` só popula um catálogo vazio. É esse modo que a Vercel usa no
// build: a primeira publicação cria os 12 produtos; os deploys seguintes não
// sobrescrevem preço/estoque/texto que o dono já editou no painel.
import "dotenv/config";
import { sql } from "drizzle-orm";
import { db } from "../server/_core/db";
import { products } from "../drizzle/schema";

const P = (f: string) => `/products/${f}.jpg`;

const rows = [
  {
    slug: "body-regata-canelada-preta",
    name: "Body Regata Canelada",
    description:
      "Body de malha canelada com decote redondo e alças finas. Peça de base que veste justa ao corpo e não marca — combina com jeans wide leg, alfaiataria e saia de paetê.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 8900,
    compareAtCents: 11900,
    stock: 14,
    sizes: ["PP", "P", "M", "G"],
    colors: ["Preto"],
    imageUrl: P("DgYsSHIiTrA"),
    images: [P("DgYsSHIiTrA")],
    isNew: true,
    isSale: true,
    isActive: true,
  },
  {
    slug: "top-tomara-que-caia-branco",
    name: "Top Tomara que Caia Estruturado",
    description:
      "Top sem alças em crepe estruturado, com decote em V e bojo modelado. Fecha com zíper invisível nas costas. Peça de festa que sustenta o look sozinha.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 12900,
    compareAtCents: null,
    stock: 9,
    sizes: ["P", "M", "G"],
    colors: ["Off-white"],
    imageUrl: P("DgYsN6CiQRl"),
    images: [P("DgYsN6CiQRl")],
    isNew: true,
    isSale: false,
    isActive: true,
  },
  {
    slug: "top-jeans-tomara-que-caia",
    name: "Top Jeans Tomara que Caia",
    description:
      "Top em denim com lavagem ácida e zíper frontal aparente. Estrutura rígida na modelagem, cós reto. Combina com a calça jeans de strass da mesma coleção.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 13900,
    compareAtCents: 16900,
    stock: 7,
    sizes: ["P", "M", "G"],
    colors: ["Cinza estonado"],
    imageUrl: P("DgYsJcHiQWB"),
    images: [P("DgYsJcHiQWB")],
    isNew: true,
    isSale: true,
    isActive: true,
  },
  {
    slug: "tenis-cano-baixo-branco-cinza",
    name: "Tênis Nike Dunk Low Branco e Cinza",
    description:
      "Nike Dunk Low em couro sintético branco com sobreposições cinza-claro (Grey Fog). Solado em borracha, entressola amortecida e cano baixo. Numeração unissex, conforto para o dia inteiro.",
    brand: "Nike",
    category: "calcados",
    audience: "feminino",
    priceCents: 24900,
    compareAtCents: 29900,
    stock: 11,
    sizes: ["34", "35", "36", "37", "38", "39", "40"],
    colors: ["Branco", "Cinza"],
    imageUrl: P("DgYrlmXiSvd"),
    images: [P("DgYrlmXiSvd")],
    isNew: false,
    isSale: true,
    isActive: true,
  },
  {
    slug: "kit-tenis-rosa-bolsa-estruturada",
    name: "Tênis Nike Dunk Low Rosa + Bolsa Estruturada",
    description:
      "Kit com Nike Dunk Low em camurça rosa e off-white, acompanhado de bolsa estruturada envernizada no mesmo tom. Duas peças que já saem combinando.",
    brand: "Nike",
    category: "calcados",
    audience: "feminino",
    priceCents: 39900,
    compareAtCents: 46900,
    stock: 5,
    sizes: ["34", "35", "36", "37", "38"],
    colors: ["Rosa", "Off-white"],
    imageUrl: P("DgYrRQkifpv"),
    images: [P("DgYrRQkifpv")],
    isNew: true,
    isSale: true,
    isActive: true,
  },
  {
    slug: "tenis-dunk-low-branco-bege",
    name: "Tênis Nike Dunk Low Branco e Bege",
    description:
      "Nike Dunk Low com painéis em lona e couro sintético, nas cores branco e bege claro (Pale Ivory). Cano baixo, solado em borracha e caixa original. Numeração feminina.",
    brand: "Nike",
    category: "calcados",
    audience: "feminino",
    priceCents: 45900,
    compareAtCents: null,
    stock: 4,
    sizes: ["34", "35", "36", "37", "38", "39"],
    colors: ["Branco", "Bege"],
    imageUrl: P("DgYrLVZiaad"),
    images: [P("DgYrLVZiaad")],
    isNew: true,
    isSale: false,
    isActive: true,
  },
  {
    slug: "calca-jeans-wide-leg-strass-azul-medio",
    name: "Calça Jeans Wide Leg Strass",
    description:
      "Calça wide leg em denim azul médio com aplicação de strass distribuída pela peça. Cintura alta, cós largo e barra ampla. O brilho é bordado, não colado.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 18900,
    compareAtCents: 22900,
    stock: 8,
    sizes: ["36", "38", "40", "42"],
    colors: ["Azul médio"],
    imageUrl: P("DgK4a-yRNq6"),
    images: [P("DgK4a-yRNq6")],
    isNew: true,
    isSale: true,
    isActive: true,
  },
  {
    slug: "calca-jeans-wide-leg-strass-classica",
    name: "Calça Jeans Wide Leg Strass Clássica",
    description:
      "A mesma modelagem wide leg com strass, em lavagem clássica. Cintura alta, caimento fluido e brilho discreto — dá para usar de dia.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 18900,
    compareAtCents: null,
    stock: 10,
    sizes: ["36", "38", "40", "42"],
    colors: ["Azul clássico"],
    imageUrl: P("DgK4Mm5vfK-"),
    images: [P("DgK4Mm5vfK-")],
    isNew: false,
    isSale: false,
    isActive: true,
  },
  {
    slug: "calca-jeans-wide-leg-strass-lavagem-clara",
    name: "Calça Jeans Wide Leg Strass Lavagem Clara",
    description:
      "Wide leg em denim de lavagem clara com strass. Ideal para o verão, combina com top tomara que caia e tênis branco.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 17900,
    compareAtCents: 21900,
    stock: 6,
    sizes: ["36", "38", "40"],
    colors: ["Azul claro"],
    imageUrl: P("DgK4HXDOhum"),
    images: [P("DgK4HXDOhum")],
    isNew: false,
    isSale: true,
    isActive: true,
  },
  {
    slug: "look-corset-vermelho-calca-jeans-cinza",
    name: "Look Corset Vermelho + Calça Jeans Cinza",
    description:
      "Conjunto com corset acetinado vermelho e calça jeans cinza estonada. O corset tem barbatanas flexíveis e amarração nas costas; a calça é de cintura alta com lavagem uniforme.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 32900,
    compareAtCents: 38900,
    stock: 4,
    sizes: ["P", "M", "G"],
    colors: ["Vermelho", "Cinza"],
    imageUrl: P("DgIi6dwCV51"),
    images: [P("DgIi6dwCV51")],
    isNew: true,
    isSale: true,
    isActive: true,
  },
  {
    slug: "corset-brocado-floral",
    name: "Corset Brocado Floral",
    description:
      "Corset em tecido brocado estruturado com estampa floral em vermelho e rosa. Bojo modelado, fechamento frontal e amarração nas costas. Peça de festa.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 15900,
    compareAtCents: null,
    stock: 6,
    sizes: ["P", "M", "G"],
    colors: ["Vermelho floral"],
    imageUrl: P("DgIi2aUibpL"),
    images: [P("DgIi2aUibpL")],
    isNew: true,
    isSale: false,
    isActive: true,
  },
  {
    slug: "conjunto-shorts-jeans-corset-branco",
    name: "Conjunto Shorts Jeans + Corset Branco",
    description:
      "Conjunto de shorts jeans listrado com detalhes destroyed e corset branco estruturado. Duas peças versáteis que funcionam juntas ou separadas.",
    brand: "CF Closet",
    category: "roupas",
    audience: "feminino",
    priceCents: 21900,
    compareAtCents: 25900,
    stock: 7,
    sizes: ["P", "M", "G"],
    colors: ["Branco", "Azul listrado"],
    imageUrl: P("DgIihpypkkL"),
    images: [P("DgIihpypkkL")],
    isNew: false,
    isSale: true,
    isActive: true,
  },
];

async function main() {
  if (process.argv.includes("--if-empty")) {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(products);
    if ((row?.n ?? 0) > 0) {
      console.log(`[seed] catálogo já tem ${row.n} produto(s) — nada a fazer.`);
      process.exit(0);
    }
  }

  let synced = 0;
  for (const row of rows) {
    await db
      .insert(products)
      .values(row)
      .onConflictDoUpdate({
        target: products.slug,
        set: { ...row, updatedAt: new Date() },
      });
    synced++;
  }
  console.log(`[seed] ${synced} produto(s) sincronizado(s) com o catálogo do perfil.`);
  process.exit(0);
}

main().catch((e) => {
  console.error("[seed] falhou", e);
  process.exit(1);
});
