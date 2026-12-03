import { Link } from "wouter";
import { LogOut, Package, ShieldCheck, User as UserIcon } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { brl, ORDER_STATUS_LABEL } from "@shared/catalog";
import { cn } from "@/lib/utils";

export default function Account() {
  const { user, logout } = useAuth();
  const orders = trpc.orders.mine.useQuery(undefined, { enabled: Boolean(user) });
  const isStaff = user?.role === "admin" || user?.role === "master";

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-12">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-6">
        <div>
          <p className="eyebrow text-accent-strong">Minha conta</p>
          <h1 className="mt-1.5 font-display text-3xl lg:text-4xl">{user?.name ?? "Olá"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{user?.email}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isStaff && (
            <Button asChild variant="outline">
              <Link to="/admin">
                <ShieldCheck className="mr-2 h-4 w-4" /> Painel da loja
              </Link>
            </Button>
          )}
          <Button variant="outline" onClick={() => void logout()}>
            <LogOut className="mr-2 h-4 w-4" /> Sair
          </Button>
        </div>
      </div>

      <section className="mt-8">
        <h2 className="mb-4 flex items-center gap-2 font-display text-2xl">
          <Package className="h-5 w-5 text-accent-strong" strokeWidth={1.5} /> Meus pedidos
        </h2>

        {orders.isLoading ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Carregando pedidos…</p>
        ) : !orders.data || orders.data.length === 0 ? (
          <div className="border border-dashed border-border px-6 py-16 text-center">
            <UserIcon className="mx-auto h-8 w-8 text-muted-foreground" strokeWidth={1.25} />
            <p className="mt-3 font-display text-xl">Você ainda não fez nenhum pedido</p>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
              Quando comprar, o pedido aparece aqui com o status do pagamento e da entrega.
            </p>
            <Button asChild className="mt-5">
              <Link to="/categoria/novidades">Ver novidades</Link>
            </Button>
          </div>
        ) : (
          <ul className="space-y-3">
            {orders.data.map((o) => (
              <li key={o.id} className="border border-border bg-card">
                <Link to={`/pedido/${o.id}`} className="block p-4 hover:bg-secondary/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-mono text-sm">#{o.id.slice(0, 8).toUpperCase()}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {new Date(o.createdAt).toLocaleDateString("pt-BR")} · {o.items.length}{" "}
                        {o.items.length === 1 ? "item" : "itens"}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={cn(
                          "border px-2 py-1 text-[0.625rem] tracking-wide uppercase",
                          ["paid", "shipped", "delivered"].includes(o.status)
                            ? "border-accent/50 text-accent-strong"
                            : o.status === "pending"
                              ? "border-border text-muted-foreground"
                              : "border-destructive/40 text-destructive",
                        )}
                      >
                        {ORDER_STATUS_LABEL[o.status] ?? o.status}
                      </span>
                      <span className="text-sm font-semibold">{brl(o.totalCents)}</span>
                    </div>
                  </div>
                  <div className="mt-3 flex gap-2">
                    {o.items.slice(0, 4).map((i) => (
                      <img key={i.id} src={i.imageUrl} alt={i.name} className="h-14 w-11 object-cover" />
                    ))}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
