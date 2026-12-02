import { Link } from "wouter";
import { brl, discountPct } from "@shared/catalog";
import { cn } from "@/lib/utils";

export interface ProductCardData {
  id: string;
  slug: string;
  name: string;
  brand: string;
  priceCents: number;
  compareAtCents: number | null;
  imageUrl: string;
  isNew: boolean;
  isSale: boolean;
  stock: number;
}

export function ProductCard({ product, className }: { product: ProductCardData; className?: string }) {
  const off = discountPct(product.priceCents, product.compareAtCents);
  const soldOut = product.stock <= 0;

  return (
    <Link to={`/produto/${product.slug}`} className={cn("group block", className)}>
      <div className="product-media relative aspect-[4/5]">
        <img
          src={product.imageUrl}
          alt={product.name}
          loading="lazy"
          className="h-full w-full object-cover"
        />

        <div className="absolute top-2.5 left-2.5 flex flex-col gap-1.5">
          {off !== null && (
            <span className="bg-destructive px-2 py-1 text-[0.625rem] font-semibold tracking-wide text-destructive-foreground">
              -{off}%
            </span>
          )}
          {product.isNew && off === null && (
            <span className="bg-foreground px-2 py-1 text-[0.625rem] font-semibold tracking-wide text-background">
              NOVO
            </span>
          )}
        </div>

        {soldOut && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/70">
            <span className="eyebrow border border-foreground px-3 py-1.5">Esgotado</span>
          </div>
        )}
      </div>

      <div className="pt-3">
        <p className="text-[0.625rem] tracking-[0.14em] text-muted-foreground uppercase">
          {product.brand}
        </p>
        <h3 className="mt-1 line-clamp-2 text-sm leading-snug font-medium">{product.name}</h3>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span className="text-sm font-semibold">{brl(product.priceCents)}</span>
          {product.compareAtCents && product.compareAtCents > product.priceCents && (
            <span className="text-xs text-muted-foreground line-through">
              {brl(product.compareAtCents)}
            </span>
          )}
        </div>
        <p className="mt-1 text-[0.6875rem] text-muted-foreground">
          ou 6x de {brl(Math.ceil(product.priceCents / 6))} sem juros
        </p>
      </div>
    </Link>
  );
}

export function ProductCardSkeleton() {
  return (
    <div className="animate-pulse">
      <div className="aspect-[4/5] bg-secondary" />
      <div className="mt-3 h-2.5 w-16 bg-secondary" />
      <div className="mt-2 h-3.5 w-full bg-secondary" />
      <div className="mt-2 h-3.5 w-20 bg-secondary" />
    </div>
  );
}
