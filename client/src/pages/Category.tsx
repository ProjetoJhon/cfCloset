import { useMemo, useState } from "react";
import { Link, useParams } from "wouter";
import { SlidersHorizontal, X } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { ProductCard, ProductCardSkeleton } from "@/components/store/ProductCard";
import { Button } from "@/components/ui/button";
import { CATEGORIES, SORT_OPTIONS, categoryBySlug, type SortValue } from "@shared/catalog";
import { cn } from "@/lib/utils";

const AUDIENCES = [
  { value: "feminino", label: "Feminino" },
  { value: "masculino", label: "Masculino" },
  { value: "infantil", label: "Infantil" },
  { value: "unissex", label: "Unissex" },
] as const;

const TYPES = [
  { value: "roupas", label: "Roupas" },
  { value: "calcados", label: "Calçados" },
] as const;

export default function Category() {
  const params = useParams<{ slug: string }>();
  const base = categoryBySlug(params.slug ?? "");

  const [sort, setSort] = useState<SortValue>("recent");
  const [audience, setAudience] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const query = useMemo(() => {
    const q: {
      category?: "roupas" | "calcados";
      audience?: "feminino" | "masculino" | "infantil" | "unissex";
      onlyNew?: boolean;
      onlySale?: boolean;
      sort: SortValue;
      limit: number;
    } = { sort, limit: 60 };
    if (base && "category" in base && base.category) q.category = base.category as "roupas" | "calcados";
    if (base && "audience" in base && base.audience) q.audience = base.audience as "feminino";
    if (base && "onlyNew" in base && base.onlyNew) q.onlyNew = true;
    if (base && "onlySale" in base && base.onlySale) q.onlySale = true;
    // Filtros laterais só valem quando a categoria base não os fixa.
    if (!q.audience && audience) q.audience = audience as "feminino";
    if (!q.category && type) q.category = type as "roupas";
    return q;
  }, [base, sort, audience, type]);

  const { data, isLoading } = trpc.catalog.list.useQuery(query);
  const title = base?.label ?? "Catálogo";
  const activeFilters = [audience, type].filter(Boolean) as string[];

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:py-12">
      {/* Breadcrumb */}
      <nav className="mb-5 flex items-center gap-2 text-xs text-muted-foreground">
        <Link to="/" className="hover:text-accent">Início</Link>
        <span>/</span>
        <span className="text-foreground">{title}</span>
      </nav>

      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div>
          <h1 className="font-display text-3xl lg:text-4xl">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isLoading ? "Carregando…" : `${data?.length ?? 0} ${data?.length === 1 ? "peça" : "peças"}`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setFiltersOpen((v) => !v)}
            className="flex items-center gap-2 border border-border px-3 py-2 text-xs lg:hidden"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Filtros
            {activeFilters.length > 0 && (
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-accent text-[0.625rem] text-accent-foreground">
                {activeFilters.length}
              </span>
            )}
          </button>

          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="hidden sm:inline">Ordenar por</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortValue)}
              className="border border-border bg-card px-3 py-2 text-xs text-foreground outline-none"
              aria-label="Ordenar produtos"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="mt-6 flex gap-8">
        {/* Filtros */}
        <aside
          className={cn(
            "w-full shrink-0 lg:block lg:w-56",
            filtersOpen ? "block" : "hidden",
          )}
        >
          <div className="space-y-7 lg:sticky lg:top-28">
            <div>
              <h2 className="eyebrow mb-3 text-muted-foreground">Categoria</h2>
              <ul className="space-y-2 text-sm">
                {CATEGORIES.map((c) => (
                  <li key={c.slug}>
                    <Link
                      to={`/categoria/${c.slug}`}
                      className={cn(
                        "hover:text-accent",
                        c.slug === params.slug ? "font-semibold text-accent" : "text-muted-foreground",
                      )}
                    >
                      {c.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="eyebrow mb-3 text-muted-foreground">Público</h2>
              <div className="flex flex-wrap gap-2">
                {AUDIENCES.map((a) => (
                  <button
                    key={a.value}
                    onClick={() => setAudience(audience === a.value ? null : a.value)}
                    className={cn(
                      "border px-2.5 py-1.5 text-xs transition-colors",
                      audience === a.value
                        ? "border-foreground bg-foreground text-background"
                        : "border-border hover:border-foreground",
                    )}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h2 className="eyebrow mb-3 text-muted-foreground">Tipo</h2>
              <div className="flex flex-wrap gap-2">
                {TYPES.map((t) => (
                  <button
                    key={t.value}
                    onClick={() => setType(type === t.value ? null : t.value)}
                    className={cn(
                      "border px-2.5 py-1.5 text-xs transition-colors",
                      type === t.value
                        ? "border-foreground bg-foreground text-background"
                        : "border-border hover:border-foreground",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {activeFilters.length > 0 && (
              <button
                onClick={() => {
                  setAudience(null);
                  setType(null);
                }}
                className="flex items-center gap-1.5 text-xs text-muted-foreground underline"
              >
                <X className="h-3 w-3" /> Limpar filtros
              </button>
            )}
          </div>
        </aside>

        {/* Grade */}
        <div className="min-w-0 flex-1">
          {isLoading ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <ProductCardSkeleton key={i} />
              ))}
            </div>
          ) : !data || data.length === 0 ? (
            <div className="border border-dashed border-border px-6 py-20 text-center">
              <p className="font-display text-2xl">Nenhuma peça encontrada</p>
              <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
                {activeFilters.length > 0
                  ? "Tente remover os filtros ou olhar outra categoria."
                  : "Esta categoria ainda está sendo montada. Veja as novidades enquanto isso."}
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                {activeFilters.length > 0 && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setAudience(null);
                      setType(null);
                    }}
                  >
                    Limpar filtros
                  </Button>
                )}
                <Button asChild>
                  <Link to="/categoria/novidades">Ver novidades</Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3">
              {data.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
