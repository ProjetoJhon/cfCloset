import { useState } from "react";
import { trpc } from "@/_core/trpc";
import { AdminShell } from "@/components/admin/AdminShell";
import { brl, ORDER_STATUS_LABEL } from "@shared/catalog";
import { cn } from "@/lib/utils";

const STATUSES = ["pending", "paid", "shipped", "delivered", "cancelled", "refunded"] as const;

export default function AdminOrders() {
  const utils = trpc.useUtils();
  const list = trpc.admin.orders.useQuery();
  const setStatus = trpc.admin.setOrderStatus.useMutation();
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("all");

  const rows = (list.data ?? []).filter((o) => filter === "all" || o.status === filter);

  async function change(id: string, status: (typeof STATUSES)[number]) {
    await setStatus.mutateAsync({ id, status });
    await utils.admin.orders.invalidate();
    await utils.admin.stats.invalidate();
  }

  return (
    <AdminShell>
      <h1 className="font-display text-3xl">Pedidos</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {list.data?.length ?? 0} pedidos · atualize o status conforme o pagamento e o envio
      </p>

      <div className="mt-5 flex flex-wrap gap-1.5">
        {["all", ...STATUSES].map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={cn(
              "border px-3 py-1.5 text-xs transition-colors",
              filter === s ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground/40",
            )}
          >
            {s === "all" ? "Todos" : ORDER_STATUS_LABEL[s]}
          </button>
        ))}
      </div>

      {list.isLoading ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Carregando pedidos…</p>
      ) : rows.length === 0 ? (
        <div className="mt-6 border border-dashed border-border bg-card px-6 py-16 text-center">
          <p className="font-display text-xl">Nenhum pedido {filter === "all" ? "ainda" : "com esse status"}</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
            {filter === "all"
              ? "Quando um cliente finalizar a compra, o pedido aparece aqui com o status do pagamento."
              : "Troque o filtro para ver os outros pedidos."}
          </p>
        </div>
      ) : (
        <ul className="mt-6 space-y-2">
          {rows.map((o) => (
            <li key={o.id} className="border border-border bg-card">
              <button
                onClick={() => setOpen(open === o.id ? null : o.id)}
                className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-secondary/40"
              >
                <div>
                  <p className="font-mono text-xs">#{o.id.slice(0, 8).toUpperCase()}</p>
                  <p className="mt-0.5 text-sm">{o.customerName}</p>
                  <p className="text-[0.6875rem] text-muted-foreground">
                    {new Date(o.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                  </p>
                </div>
                <div className="flex items-center gap-3">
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
                  <span className="text-sm font-semibold">{brl(o.totalCents)}</span>
                </div>
              </button>

              {open === o.id && (
                <div className="border-t border-border px-4 py-4">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div>
                      <h3 className="eyebrow mb-2 text-muted-foreground">Itens</h3>
                      <ul className="space-y-2">
                        {o.items.map((i) => (
                          <li key={i.id} className="flex items-center gap-2 text-xs">
                            <img src={i.imageUrl} alt="" className="h-10 w-8 object-cover" />
                            <span className="flex-1">
                              {i.name} {i.size && `· ${i.size}`} · {i.qty}x
                            </span>
                            <span>{brl(i.unitPriceCents * i.qty)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h3 className="eyebrow mb-2 text-muted-foreground">Entrega</h3>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {o.customerEmail} · {o.customerPhone}
                        <br />
                        {o.shipStreet}, {o.shipNumber} {o.shipComplement}
                        <br />
                        {o.shipDistrict} · {o.shipCity}/{o.shipState} · CEP {o.shipCep}
                      </p>
                      <p className="mt-2 text-xs text-muted-foreground">
                        Pagamento: {o.paymentProvider ?? "não iniciado"}
                        {o.paymentRef ? ` · ref ${o.paymentRef.slice(0, 18)}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
                    <span className="text-xs text-muted-foreground">Alterar status:</span>
                    {STATUSES.map((s) => (
                      <button
                        key={s}
                        onClick={() => void change(o.id, s)}
                        disabled={o.status === s || setStatus.isPending}
                        className={cn(
                          "border px-2.5 py-1 text-[0.6875rem] transition-colors",
                          o.status === s
                            ? "border-foreground bg-foreground text-background"
                            : "border-border hover:border-foreground/50",
                        )}
                      >
                        {ORDER_STATUS_LABEL[s]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </AdminShell>
  );
}
