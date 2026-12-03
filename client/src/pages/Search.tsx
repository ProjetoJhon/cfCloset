import { useState } from "react";
import { Link, useSearch } from "wouter";
import { trpc } from "@/_core/trpc";
import { ProductCard, ProductCardSkeleton } from "@/components/store/ProductCard";
import { Button } from "@/components/ui/button";
import { SORT_OPTIONS, type SortValue } from "@shared/catalog";

export default function Search() {
  const raw = useSearch();
  const q = new URLSearchParams(raw).get("q") ?? "";
  const [sort, setSort] = useState<SortValue>("recent");

  const { data, isLoading } = trpc.catalog.list.useQuery(
    { search: q, sort, limit: 60 },
    { enabled: q.trim().length > 0 },
  );

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:py-12">
      <nav className="mb-5 flex items-center gap-2 text-xs text-muted-foreground">
        <Link to="/" className="hover:text-accent-strong">Início</Link>
        <span>/</span>
        <span className="text-foreground">Busca</span>
      </nav>

      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="font-display text-3xl lg:text-4xl">
            {q ? `Resultados para “${q}”` : "Buscar"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isLoading ? "Buscando…" : `${data?.length ?? 0} ${data?.length === 1 ? "peça" : "peças"} encontradas`}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="hidden sm:inline">Ordenar por</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortValue)}
            className="border border-border bg-card px-3 py-2 text-xs outline-none"
            aria-label="Ordenar resultados"
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-8">
        {!q.trim() ? (
          <div className="border border-dashed border-border px-6 py-20 text-center">
            <p className="font-display text-2xl">O que você procura?</p>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
              Use a busca no topo da página para encontrar peças por nome, marca ou descrição.
            </p>
          </div>
        ) : isLoading ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => <ProductCardSkeleton key={i} />)}
          </div>
        ) : !data || data.length === 0 ? (
          <div className="border border-dashed border-border px-6 py-20 text-center">
            <p className="font-display text-2xl">Nada encontrado para “{q}”</p>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
              Tente um termo mais curto, como “jeans”, “corset” ou “tênis”.
            </p>
            <Button asChild className="mt-6">
              <Link to="/categoria/novidades">Ver novidades</Link>
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
            {data.map((p) => <ProductCard key={p.id} product={p} />)}
          </div>
        )}
      </div>
    </main>
  );
}
