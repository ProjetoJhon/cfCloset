import { Link } from "wouter";
import { ArrowRight, Truck, CreditCard, RefreshCw, ShieldCheck } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { ProductCard, ProductCardSkeleton } from "@/components/store/ProductCard";
import { Button } from "@/components/ui/button";
import { BRAND } from "@shared/catalog";

const HERO = {
  image: "/products/DgIi6dwCV51.jpg",
  eyebrow: "Moda Feminina",
  title: "Seu estilo,\nsua essência",
  text: "Vista-se de poder e elegância. Peças selecionadas de roupas e calçados para quem não passa despercebida — novidades toda semana.",
  cta: { label: "Ver novidades", to: "/categoria/novidades" },
  cta2: { label: "Promoções", to: "/categoria/promocoes" },
};

const TILES = [
  { label: "Roupas Feminino", to: "/categoria/feminino-roupas", image: "/products/DgYsN6CiQRl.jpg" },
  { label: "Calçados Feminino", to: "/categoria/feminino-calcados", image: "/products/DgYrRQkifpv.jpg" },
  { label: "Novidades", to: "/categoria/novidades", image: "/products/DgK4a-yRNq6.jpg" },
  { label: "Promoções", to: "/categoria/promocoes", image: "/products/DgIi2aUibpL.jpg" },
];

function Shelf({
  title,
  subtitle,
  href,
  filter,
}: {
  title: string;
  subtitle?: string;
  href: string;
  filter: { onlyNew?: boolean; onlySale?: boolean; category?: "roupas" | "calcados" };
}) {
  const { data, isLoading } = trpc.catalog.list.useQuery({ ...filter, sort: "recent", limit: 8 });

  return (
    <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-16">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl lg:text-4xl">{title}</h2>
          {subtitle && <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        <Link
          to={href}
          className="group flex shrink-0 items-center gap-1.5 text-xs tracking-wide uppercase hover:text-accent-strong"
        >
          Ver tudo
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </Link>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <ProductCardSkeleton key={i} />
          ))}
        </div>
      ) : !data || data.length === 0 ? (
        <div className="border border-dashed border-border px-6 py-14 text-center">
          <p className="font-display text-xl">Nada por aqui ainda</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
            Esta prateleira está sendo montada. Enquanto isso, veja o catálogo completo.
          </p>
          <Button asChild variant="outline" className="mt-5">
            <Link to="/categoria/novidades">Ver o catálogo</Link>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
          {data.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
    </section>
  );
}

export default function Home() {
  return (
    <main>
      {/* Hero */}
      <section className="relative overflow-hidden bg-primary text-primary-foreground">
        <div className="mx-auto grid max-w-7xl items-center gap-0 lg:grid-cols-2">
          <div className="order-2 px-6 py-12 sm:px-10 lg:order-1 lg:py-24 lg:pr-16">
            <p className="eyebrow text-accent">{HERO.eyebrow}</p>
            <h1 className="mt-4 font-display text-[2.75rem] leading-[0.95] whitespace-pre-line sm:text-6xl lg:text-7xl">
              {HERO.title}
            </h1>
            <p className="mt-5 max-w-md text-sm leading-relaxed text-primary-foreground/75 sm:text-base">
              {HERO.text}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-accent text-accent-foreground hover:bg-accent/90">
                <Link to={HERO.cta.to}>{HERO.cta.label}</Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10"
              >
                <Link to={HERO.cta2.to}>{HERO.cta2.label}</Link>
              </Button>
            </div>
            <p className="mt-8 text-xs tracking-wide text-primary-foreground/75">
              {BRAND.handle} · envio para todo o Brasil
            </p>
          </div>
          <div className="order-1 lg:order-2">
            <img
              src={HERO.image}
              alt="Look da coleção CF Closet"
              className="h-[52vh] w-full object-cover sm:h-[60vh] lg:h-[78vh]"
            />
          </div>
        </div>
      </section>

      {/* Benefícios */}
      <section className="border-b border-border bg-card">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-px bg-border sm:grid-cols-4">
          {[
            { icon: Truck, title: "Frete grátis", text: "Acima de R$ 299" },
            { icon: CreditCard, title: "6x sem juros", text: "No cartão" },
            { icon: RefreshCw, title: "Troca fácil", text: "Em até 7 dias" },
            { icon: ShieldCheck, title: "Compra segura", text: "Pagamento no provedor" },
          ].map((b) => (
            <div key={b.title} className="flex items-center gap-3 bg-card px-4 py-5 sm:px-6">
              <b.icon className="h-5 w-5 shrink-0 text-accent-strong" strokeWidth={1.5} />
              <div>
                <p className="text-xs font-semibold sm:text-sm">{b.title}</p>
                <p className="text-[0.6875rem] text-muted-foreground">{b.text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Categorias em destaque */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-16">
        <div className="mb-6 flex items-end justify-between">
          <h2 className="font-display text-3xl lg:text-4xl">Compre por categoria</h2>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          {TILES.map((t) => (
            <Link key={t.to} to={t.to} className="group relative block overflow-hidden">
              <div className="product-media aspect-[3/4]">
                <img src={t.image} alt={t.label} className="h-full w-full object-cover" loading="lazy" />
              </div>
              <div className="absolute inset-0 bg-gradient-to-t from-foreground/70 via-foreground/10 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-4">
                <p className="font-display text-lg text-background lg:text-xl">{t.label}</p>
                <span className="mt-1 inline-flex items-center gap-1 text-[0.625rem] tracking-[0.14em] text-background/80 uppercase">
                  Comprar <ArrowRight className="h-3 w-3" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      <Shelf
        title="Novidades"
        subtitle="O que acabou de chegar na loja"
        href="/categoria/novidades"
        filter={{ onlyNew: true }}
      />

      {/* Faixa editorial */}
      <section className="bg-secondary">
        <div className="mx-auto grid max-w-7xl items-center gap-8 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:py-20">
          <div>
            <p className="eyebrow text-accent-strong">Sobre a CF Closet</p>
            <h2 className="mt-3 font-display text-3xl leading-tight lg:text-4xl">
              Moda que valoriza você
            </h2>
            <p className="mt-4 max-w-lg text-sm leading-relaxed text-muted-foreground">
              CF Closet | Moda Feminina. Vista-se de poder e elegância com peças que valorizam você
              e traduzem seu estilo e essência. Cada item do catálogo é escolhido por caimento,
              tecido e acabamento — do jeans wide leg com strass ao corset estruturado.
            </p>
            <div className="mt-6 grid max-w-md grid-cols-3 gap-4 border-t border-border pt-6">
              {[
                { n: "12", l: "peças na coleção" },
                { n: "6x", l: "sem juros" },
                { n: "2 dias", l: "para postar" },
              ].map((s) => (
                <div key={s.l}>
                  <p className="font-display text-2xl">{s.n}</p>
                  <p className="text-[0.6875rem] text-muted-foreground">{s.l}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <img src="/products/DgYsJcHiQWB.jpg" alt="Top jeans" className="aspect-[3/4] w-full object-cover" loading="lazy" />
            <img src="/products/DgK4HXDOhum.jpg" alt="Calça jeans" className="mt-8 aspect-[3/4] w-full object-cover" loading="lazy" />
          </div>
        </div>
      </section>

      <Shelf
        title="Promoções"
        subtitle="Preços que não voltam"
        href="/categoria/promocoes"
        filter={{ onlySale: true }}
      />

      {/* Instagram */}
      <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6">
        <div className="border border-border bg-card px-6 py-10 text-center">
          <p className="eyebrow text-accent-strong">Instagram</p>
          <h2 className="mt-2 font-display text-2xl lg:text-3xl">Acompanhe os lançamentos</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Looks que valorizam você, novidades e bastidores — tudo primeiro no {BRAND.handle}.
            Pedidos também pelo Direct ou WhatsApp.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Button asChild variant="outline">
              <a href={BRAND.instagram} target="_blank" rel="noreferrer">
                Seguir no Instagram
              </a>
            </Button>
            <Button asChild variant="ghost">
              <a href={BRAND.threads} target="_blank" rel="noreferrer">
                Ver no Threads
              </a>
            </Button>
          </div>
        </div>
      </section>
    </main>
  );
}
