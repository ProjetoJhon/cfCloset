import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { Menu, Search, ShoppingBag, User, X, ChevronDown, AtSign, MessagesSquare } from "lucide-react";
import { useAuth } from "@/_core/useAuth";
import { useCart } from "@/lib/cart";
import { BRAND, CATEGORIES } from "@shared/catalog";
import { cn } from "@/lib/utils";

const NAV = [
  { label: "Feminino", items: [
    { label: "Roupas", to: "/categoria/feminino-roupas" },
    { label: "Calçados", to: "/categoria/feminino-calcados" },
  ]},
  { label: "Novidades", to: "/categoria/novidades" },
  { label: "Promoções", to: "/categoria/promocoes", accent: true },
];

export function AnnouncementBar() {
  const messages = [
    "Frete grátis acima de R$ 299 para todo o Brasil",
    "Parcele em até 6x sem juros no cartão",
    "Pix com aprovação imediata",
    "Envio em até 2 dias úteis",
  ];
  return (
    <div className="bg-primary text-primary-foreground">
      <div className="overflow-hidden py-2">
        <div className="marquee-track">
          {[0, 1].map((dup) => (
            <div key={dup} className="flex shrink-0 items-center">
              {messages.map((m) => (
                <span key={m} className="eyebrow flex items-center gap-6 px-6 whitespace-nowrap opacity-90">
                  {m}
                  <span className="text-accent">◆</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Header() {
  const { user } = useAuth();
  const { count, openCart } = useCart();
  const [location, navigate] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [openMenu, setOpenMenu] = useState<string | null>(null);

  useEffect(() => {
    setMobileOpen(false);
    setSearchOpen(false);
    setOpenMenu(null);
  }, [location]);

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    const q = term.trim();
    if (!q) return;
    navigate(`/busca?q=${encodeURIComponent(q)}`);
    setSearchOpen(false);
  }

  return (
    <>
      <AnnouncementBar />
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:h-20 lg:gap-6">
          <button
            className="-ml-1 p-2 lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="Abrir menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <Link to="/" className="shrink-0">
            <span className="font-display text-2xl leading-none tracking-tight lg:text-[1.75rem]">
              CF <span className="text-accent-strong">Closet</span>
            </span>
            <span className="mt-0.5 hidden text-[0.5625rem] tracking-[0.22em] text-muted-foreground uppercase lg:block">
              {BRAND.descriptor}
            </span>
          </Link>

          <nav className="ml-4 hidden items-center gap-1 lg:flex">
            {NAV.map((item) =>
              item.items ? (
                <div
                  key={item.label}
                  className="relative"
                  onMouseEnter={() => setOpenMenu(item.label)}
                  onMouseLeave={() => setOpenMenu(null)}
                >
                  <button
                    className={cn(
                      "flex items-center gap-1 px-3 py-2 text-sm transition-colors hover:text-accent-strong",
                      openMenu === item.label && "text-accent-strong",
                    )}
                  >
                    {item.label}
                    <ChevronDown className="h-3 w-3" />
                  </button>
                  {openMenu === item.label && (
                    <div className="absolute top-full left-0 w-52 border border-border bg-card p-2 shadow-lg">
                      {item.items.map((sub) => (
                        <Link
                          key={sub.to}
                          to={sub.to}
                          className="block px-3 py-2 text-sm transition-colors hover:bg-secondary"
                        >
                          {sub.label}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <Link
                  key={item.label}
                  to={item.to!}
                  className={cn(
                    "px-3 py-2 text-sm transition-colors hover:text-accent-strong",
                    item.accent && "text-destructive",
                  )}
                >
                  {item.label}
                </Link>
              ),
            )}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            <form onSubmit={submitSearch} className="hidden items-center md:flex">
              <div className="flex h-9 items-center border border-border bg-card px-3">
                <Search className="h-4 w-4 text-muted-foreground" />
                <input
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  placeholder="Buscar peças, marcas…"
                  className="w-40 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground lg:w-56"
                  aria-label="Buscar produtos"
                />
              </div>
            </form>

            <button
              className="p-2 md:hidden"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label="Buscar"
            >
              <Search className="h-5 w-5" />
            </button>

            <Link
              to={user ? "/minha-conta" : "/login"}
              className="hidden p-2 sm:block"
              aria-label={user ? "Minha conta" : "Entrar"}
            >
              <User className="h-5 w-5" />
            </Link>

            <button onClick={openCart} className="relative p-2" aria-label="Abrir carrinho">
              <ShoppingBag className="h-5 w-5" />
              {count > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[0.625rem] font-semibold text-accent-foreground">
                  {count}
                </span>
              )}
            </button>
          </div>
        </div>

        {searchOpen && (
          <form onSubmit={submitSearch} className="border-t border-border px-4 py-3 md:hidden">
            <div className="flex h-10 items-center border border-border bg-card px-3">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input
                autoFocus
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="Buscar peças, marcas…"
                className="w-full bg-transparent px-2 text-sm outline-none"
                aria-label="Buscar produtos"
              />
            </div>
          </form>
        )}
      </header>

      {/* Menu mobile */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-foreground/40" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[85%] max-w-sm flex-col bg-background">
            <div className="flex h-16 items-center justify-between border-b border-border px-4">
              <span className="font-display text-xl">
                CF <span className="text-accent-strong">Closet</span>
              </span>
              <button onClick={() => setMobileOpen(false)} aria-label="Fechar menu">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-4">
              {CATEGORIES.map((c) => (
                <Link
                  key={c.slug}
                  to={`/categoria/${c.slug}`}
                  className="block border-b border-border py-3.5 text-base"
                >
                  {c.label}
                </Link>
              ))}
              <div className="mt-6 space-y-3">
                <Link to={user ? "/minha-conta" : "/login"} className="block text-sm text-muted-foreground">
                  {user ? "Minha conta" : "Entrar / Criar conta"}
                </Link>
                <a
                  href={BRAND.instagram}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 text-sm text-muted-foreground"
                >
                  <AtSign className="h-4 w-4" /> {BRAND.handle}
                </a>
                <a
                  href={BRAND.threads}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 text-sm text-muted-foreground"
                >
                  <MessagesSquare className="h-4 w-4" /> Threads · {BRAND.handle}
                </a>
              </div>
            </nav>
          </div>
        </div>
      )}
    </>
  );
}

export function Footer() {
  return (
    <footer className="mt-20 border-t border-border bg-card">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span className="font-display text-2xl">
              CF <span className="text-accent-strong">Closet</span>
            </span>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">
              {BRAND.name} | {BRAND.descriptor}. {BRAND.slogan}. {BRAND.promise}.
            </p>
            <div className="mt-4 space-y-2">
              <a
                href={BRAND.instagram}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 text-sm hover:text-accent-strong"
              >
                <AtSign className="h-4 w-4" /> {BRAND.handle}
              </a>
              <a
                href={BRAND.threads}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 text-sm hover:text-accent-strong"
              >
                <MessagesSquare className="h-4 w-4" /> Threads · {BRAND.handle}
              </a>
            </div>
          </div>

          <div>
            <h3 className="eyebrow text-muted-foreground">Comprar</h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {CATEGORIES.map((c) => (
                <li key={c.slug}>
                  <Link to={`/categoria/${c.slug}`} className="hover:text-accent-strong">
                    {c.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="eyebrow text-muted-foreground">Ajuda</h3>
            <ul className="mt-4 space-y-2.5 text-sm text-muted-foreground">
              <li>Trocas em até 7 dias</li>
              <li>Envio em até 2 dias úteis</li>
              <li>Frete grátis acima de R$ 299</li>
              <li>Parcele em até 6x sem juros</li>
              <li>
                <Link to="/minha-conta" className="hover:text-accent-strong">
                  Meus pedidos
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="eyebrow text-muted-foreground">Pagamento</h3>
            <div className="mt-4 flex flex-wrap gap-2">
              {["Pix", "Visa", "Master", "Elo", "Boleto"].map((p) => (
                <span
                  key={p}
                  className="border border-border px-2.5 py-1 text-[0.6875rem] tracking-wide text-muted-foreground"
                >
                  {p}
                </span>
              ))}
            </div>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              O pagamento é processado na página segura do provedor. A loja não recebe nem armazena
              dados do seu cartão.
            </p>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} CF Closet. Todos os direitos reservados.</p>
          <p>Pedidos pelo Instagram ou WhatsApp · {BRAND.handle}</p>
        </div>
      </div>
    </footer>
  );
}
