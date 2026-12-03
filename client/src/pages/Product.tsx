import { useState } from "react";
import { Link, useParams } from "wouter";
import { ChevronRight, Minus, Plus, Truck, RefreshCw, ShieldCheck, Check } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useCart } from "@/lib/cart";
import { ProductCard } from "@/components/store/ProductCard";
import { Button } from "@/components/ui/button";
import { brl, discountPct, AUDIENCE_LABEL, CATEGORY_LABEL } from "@shared/catalog";
import { cn } from "@/lib/utils";

export default function Product() {
  const params = useParams<{ slug: string }>();
  const { add } = useCart();
  const [size, setSize] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [activeImage, setActiveImage] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading, isError } = trpc.catalog.bySlug.useQuery({ slug: params.slug ?? "" });

  if (isLoading) {
    return (
      <main className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="aspect-[4/5] animate-pulse bg-secondary" />
          <div className="space-y-4">
            <div className="h-3 w-24 animate-pulse bg-secondary" />
            <div className="h-8 w-3/4 animate-pulse bg-secondary" />
            <div className="h-5 w-32 animate-pulse bg-secondary" />
          </div>
        </div>
      </main>
    );
  }

  if (isError || !data) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-24 text-center">
        <h1 className="font-display text-3xl">Peça não encontrada</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Ela pode ter saído do catálogo. Veja o que está disponível agora.
        </p>
        <Button asChild className="mt-6">
          <Link to="/categoria/novidades">Ver novidades</Link>
        </Button>
      </main>
    );
  }

  const { product, related } = data;
  const off = discountPct(product.priceCents, product.compareAtCents);
  const gallery = product.images.length > 0 ? product.images : [product.imageUrl];
  const soldOut = product.stock <= 0;
  const needsSize = product.sizes.length > 0;

  function handleAdd() {
    setError(null);
    if (needsSize && !size) {
      setError("Escolha um tamanho para continuar.");
      return;
    }
    add({ productId: product.id, qty, size: size ?? "" });
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-10">
      <nav className="mb-5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Link to="/" className="hover:text-accent-strong">Início</Link>
        <ChevronRight className="h-3 w-3" />
        <Link to={`/categoria/${product.audience === "feminino" && product.category === "roupas" ? "feminino-roupas" : product.category === "calcados" ? "feminino-calcados" : "novidades"}`} className="hover:text-accent-strong">
          {CATEGORY_LABEL[product.category] ?? "Catálogo"}
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground">{product.name}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-14">
        {/* Galeria */}
        <div>
          <div className="product-media aspect-[4/5] bg-secondary">
            <img
              src={gallery[activeImage]}
              alt={product.name}
              className="h-full w-full object-cover"
            />
          </div>
          {gallery.length > 1 && (
            <div className="mt-3 flex gap-2">
              {gallery.map((g, i) => (
                <button
                  key={g}
                  onClick={() => setActiveImage(i)}
                  className={cn(
                    "h-20 w-16 overflow-hidden border-2",
                    i === activeImage ? "border-foreground" : "border-transparent",
                  )}
                  aria-label={`Ver imagem ${i + 1}`}
                >
                  <img src={g} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Informações */}
        <div className="lg:pt-2">
          <p className="text-[0.625rem] tracking-[0.18em] text-muted-foreground uppercase">
            {product.brand}
          </p>
          <h1 className="mt-2 font-display text-3xl leading-tight lg:text-4xl">{product.name}</h1>

          <div className="mt-4 flex flex-wrap items-baseline gap-3">
            <span className="text-2xl font-semibold">{brl(product.priceCents)}</span>
            {product.compareAtCents && product.compareAtCents > product.priceCents && (
              <>
                <span className="text-sm text-muted-foreground line-through">
                  {brl(product.compareAtCents)}
                </span>
                {off !== null && (
                  <span className="bg-destructive px-2 py-0.5 text-[0.625rem] font-semibold text-destructive-foreground">
                    -{off}%
                  </span>
                )}
              </>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            ou 6x de {brl(Math.ceil(product.priceCents / 6))} sem juros ·{" "}
            <span className="text-accent-strong">5% off no Pix</span>
          </p>

          <div className="mt-6 space-y-5 border-t border-border pt-6">
            {needsSize && (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium tracking-wide uppercase">Tamanho</span>
                  <span className="text-xs text-muted-foreground">
                    {size ? `Selecionado: ${size}` : "Selecione"}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {product.sizes.map((s) => (
                    <button
                      key={s}
                      onClick={() => setSize(s)}
                      className={cn(
                        "min-w-11 border px-3 py-2 text-sm transition-colors",
                        size === s
                          ? "border-foreground bg-foreground text-background"
                          : "border-border hover:border-foreground",
                      )}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {product.colors.length > 0 && (
              <div>
                <span className="text-xs font-medium tracking-wide uppercase">Cor</span>
                <p className="mt-1.5 text-sm text-muted-foreground">{product.colors.join(" · ")}</p>
              </div>
            )}

            <div className="flex items-center gap-4">
              <div className="flex items-center border border-border">
                <button
                  className="px-3 py-2.5"
                  onClick={() => setQty((v) => Math.max(1, v - 1))}
                  aria-label="Diminuir quantidade"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-8 text-center text-sm">{qty}</span>
                <button
                  className="px-3 py-2.5"
                  onClick={() => setQty((v) => Math.min(20, v + 1))}
                  aria-label="Aumentar quantidade"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <span className="text-xs text-muted-foreground">
                {soldOut ? "Sem estoque" : `${product.stock} em estoque`}
              </span>
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <Button
              size="lg"
              className="w-full"
              onClick={handleAdd}
              disabled={soldOut}
            >
              {soldOut ? "Esgotado" : "Adicionar à sacola"}
            </Button>

            <div className="grid gap-2.5 border-t border-border pt-5 text-xs text-muted-foreground">
              <p className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-accent-strong" /> Frete grátis acima de R$ 299 · envio em até 2 dias úteis
              </p>
              <p className="flex items-center gap-2">
                <RefreshCw className="h-4 w-4 text-accent-strong" /> Troca em até 7 dias após o recebimento
              </p>
              <p className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-accent-strong" /> Pagamento processado no site do provedor
              </p>
            </div>
          </div>

          <div className="mt-8 border-t border-border pt-6">
            <h2 className="eyebrow mb-3 text-muted-foreground">Descrição</h2>
            <p className="text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
              {product.description}
            </p>
            <dl className="mt-5 grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-muted-foreground">Categoria</dt>
                <dd className="mt-0.5">{CATEGORY_LABEL[product.category] ?? product.category}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Público</dt>
                <dd className="mt-0.5">{AUDIENCE_LABEL[product.audience] ?? product.audience}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Marca</dt>
                <dd className="mt-0.5">{product.brand}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Referência</dt>
                <dd className="mt-0.5 font-mono text-[0.6875rem]">{product.slug}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>

      {related.length > 0 && (
        <section className="mt-16 border-t border-border pt-10">
          <h2 className="mb-6 font-display text-2xl lg:text-3xl">Você também pode gostar</h2>
          <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      )}

      <div className="mt-10 flex items-center gap-2 text-xs text-muted-foreground">
        <Check className="h-3.5 w-3.5 text-accent-strong" />
        Peça original CF Closet · nota fiscal em todos os pedidos
      </div>
    </main>
  );
}
