import { Link } from "wouter";
import { Package, ShoppingCart, Users, TrendingUp, AlertTriangle, ArrowRight } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { AdminShell } from "@/components/admin/AdminShell";
import { brl, ORDER_STATUS_LABEL } from "@shared/catalog";
import { cn } from "@/lib/utils";

export default function AdminHome() {
  const { user } = useAuth();
  const isMaster = user?.role === "master";
  const stats = trpc.admin.stats.useQuery();
  const orders = trpc.admin.orders.useQuery();
  const products = trpc.admin.products.useQuery();

  const s = stats.data;
  const recent = (orders.data ?? []).slice(0, 6);
  const lowStock = (products.data ?? []).filter((p) => p.stock <= 3).slice(0, 5);

  return (
    <AdminShell>
      <h1 className="font-display text-3xl">Visão geral</h1>
      <p className="mt-1 text-sm text-muted-foreground">O que está acontecendo na loja agora.</p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Receita confirmada", value: brl(s?.orders.revenue ?? 0), icon: TrendingUp, hint: `${s?.orders.paid ?? 0} pedidos pagos` },
          { label: "Pedidos", value: String(s?.orders.total ?? 0), icon: ShoppingCart, hint: `${s?.orders.pending ?? 0} aguardando pagamento` },
          { label: "Produtos ativos", value: String(s?.products.active ?? 0), icon: Package, hint: `${s?.products.total ?? 0} no catálogo` },
          { label: "Clientes", value: String(s?.users ?? 0), icon: Users, hint: "contas criadas" },
        ].map((c) => (
          <div key={c.label} className="border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <span className="text-[0.625rem] tracking-[0.14em] text-muted-foreground uppercase">{c.label}</span>
              <c.icon className="h-4 w-4 text-accent-strong" strokeWidth={1.5} />
            </div>
            <p className="mt-3 font-display text-2xl">{c.value}</p>
            <p className="mt-0.5 text-[0.6875rem] text-muted-foreground">{c.hint}</p>
          </div>
        ))}
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section className="border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <h2 className="font-display text-xl">Pedidos recentes</h2>
            <Link to="/admin/pedidos" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-accent-strong">
              Ver todos <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          {!orders.data || orders.data.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <p className="text-sm text-muted-foreground">
                Nenhum pedido ainda. Quando alguém comprar, aparece aqui.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {recent.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="font-mono text-xs">#{o.id.slice(0, 8).toUpperCase()}</p>
                    <p className="truncate text-xs text-muted-foreground">{o.customerName}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span
                      className={cn(
                        "border px-2 py-0.5 text-[0.5625rem] tracking-wide uppercase",
                        ["paid", "shipped", "delivered"].includes(o.status)
                          ? "border-accent/50 text-accent-strong"
                          : o.status === "pending"
                            ? "border-border text-muted-foreground"
                            : "border-destructive/40 text-destructive",
                      )}
                    >
                      {ORDER_STATUS_LABEL[o.status] ?? o.status}
                    </span>
                    <span className="text-sm font-medium">{brl(o.totalCents)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <h2 className="font-display text-xl">Estoque baixo</h2>
            {isMaster && (
              <Link to="/admin/produtos" className="text-xs text-muted-foreground hover:text-accent-strong">
                Gerenciar
              </Link>
            )}
          </div>
          {lowStock.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <p className="text-sm text-muted-foreground">Todo o catálogo tem estoque saudável.</p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {lowStock.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-5 py-3">
                  <img src={p.imageUrl} alt="" className="h-12 w-10 object-cover" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{p.name}</p>
                    <p className="text-[0.6875rem] text-muted-foreground">{p.stock} em estoque</p>
                  </div>
                  {p.stock === 0 && <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
