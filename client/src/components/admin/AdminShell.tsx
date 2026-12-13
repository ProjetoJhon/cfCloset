import { Link, useLocation } from "wouter";
import { LayoutDashboard, Package, ShoppingCart, Users, Store, LogOut } from "lucide-react";
import { useAuth } from "@/_core/useAuth";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/admin", label: "Visão geral", icon: LayoutDashboard, exact: true },
  { to: "/admin/produtos", label: "Produtos", icon: Package },
  { to: "/admin/pedidos", label: "Pedidos", icon: ShoppingCart },
  { to: "/admin/usuarios", label: "Usuários", icon: Users, masterOnly: true },
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const [location] = useLocation();
  const isMaster = user?.role === "master";

  return (
    <div className="min-h-screen bg-secondary/40">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex h-[4.5rem] max-w-7xl items-center gap-4 px-4 sm:px-6">
          <Link to="/" className="shrink-0" aria-label="CF Closet — página inicial">
            <img src="/products/logo-marca.png" alt="CF Closet | Moda Feminina" className="h-14 w-auto max-w-[9rem] object-contain" />
          </Link>
          <span className="border-l border-border pl-4 text-[10px] tracking-[0.18em] text-muted-foreground uppercase">
            Painel da loja
          </span>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-xs text-muted-foreground sm:block">
              {user?.email} · {isMaster ? "master" : "admin"}
            </span>
            <Link to="/" className="flex items-center gap-1.5 text-xs text-foreground/80 hover:text-accent-strong">
              <Store className="h-3.5 w-3.5" /> Ver loja
            </Link>
            <button onClick={() => void logout()} className="flex items-center gap-1.5 text-xs text-foreground/80 hover:text-accent-strong">
              <LogOut className="h-3.5 w-3.5" /> Sair
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-border">
          {/* abas do painel */}
          {TABS.filter((t) => !t.masterOnly || isMaster).map((t) => {
            const active = t.exact ? location === t.to : location.startsWith(t.to);
            return (
              <Link
                key={t.to}
                to={t.to}
                className={cn(
                  "flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm transition-colors",
                  active
                    ? "border-accent font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
              </Link>
            );
          })}
        </nav>
        {children}
      </div>
    </div>
  );
}
