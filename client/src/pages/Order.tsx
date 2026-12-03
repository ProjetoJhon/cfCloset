import { useEffect, useRef } from "react";
import { Link, useParams, useSearch } from "wouter";
import { CheckCircle2, Clock, Truck, Package, XCircle, ArrowLeft } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { Button } from "@/components/ui/button";
import { brl, ORDER_STATUS_LABEL } from "@shared/catalog";
import { cn } from "@/lib/utils";

const STATUS_ICON: Record<string, typeof Clock> = {
  pending: Clock,
  paid: CheckCircle2,
  shipped: Truck,
  delivered: Package,
  cancelled: XCircle,
  refunded: XCircle,
};

export default function Order() {
  const params = useParams<{ id: string }>();
  const search = useSearch();
  const returned = new URLSearchParams(search).get("status") === "retorno";
  const synced = useRef(false);

  const orderQuery = trpc.orders.byId.useQuery({ id: params.id ?? "" }, { enabled: Boolean(params.id) });
  const sync = trpc.orders.syncPayment.useMutation();
  const utils = trpc.useUtils();

  // Ao voltar do provedor, confirma o pagamento na API (cobre webhook atrasado).
  useEffect(() => {
    if (!returned || synced.current || !orderQuery.data) return;
    if (orderQuery.data.status !== "pending") return;
    synced.current = true;
    sync
      .mutateAsync({ id: orderQuery.data.id })
      .then(() => utils.orders.byId.invalidate({ id: params.id }))
      .catch(() => {
        /* o webhook ainda pode chegar; a tela mostra o status atual */
      });
  }, [returned, orderQuery.data, sync, utils, params.id]);

  if (orderQuery.isLoading) {
    return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-sm text-muted-foreground">Carregando pedido…</main>;
  }

  if (orderQuery.isError || !orderQuery.data) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="font-display text-3xl">Pedido não encontrado</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Ele pode pertencer a outra conta. Veja seus pedidos em Minha conta.
        </p>
        <Button asChild className="mt-6">
          <Link to="/minha-conta">Minha conta</Link>
        </Button>
      </main>
    );
  }

  const order = orderQuery.data;
  const Icon = STATUS_ICON[order.status] ?? Clock;
  const isPaid = ["paid", "shipped", "delivered"].includes(order.status);

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:py-12">
      <Link to="/minha-conta" className="mb-6 flex items-center gap-1.5 text-xs text-muted-foreground hover:text-accent-strong">
        <ArrowLeft className="h-3.5 w-3.5" /> Meus pedidos
      </Link>

      <div className={cn("border p-6", isPaid ? "border-accent/40 bg-accent/5" : "border-border bg-card")}>
        <div className="flex items-start gap-3">
          <Icon className={cn("mt-0.5 h-6 w-6 shrink-0", isPaid ? "text-accent-strong" : "text-muted-foreground")} strokeWidth={1.5} />
          <div>
            <h1 className="font-display text-2xl lg:text-3xl">
              {isPaid ? "Pagamento confirmado" : order.status === "pending" ? "Aguardando confirmação do pagamento" : ORDER_STATUS_LABEL[order.status]}
            </h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              {isPaid
                ? "Recebemos seu pagamento. Você recebe o código de rastreio assim que a peça for postada."
                : order.status === "pending"
                  ? "Se você acabou de pagar, a confirmação pode levar alguns instantes. Atualize a página em um minuto."
                  : "Fale com a loja pelo Instagram se precisar de ajuda com este pedido."}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-6 border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
          <div>
            <p className="text-[0.625rem] tracking-[0.14em] text-muted-foreground uppercase">Pedido</p>
            <p className="mt-0.5 font-mono text-sm">#{order.id.slice(0, 8).toUpperCase()}</p>
          </div>
          <div className="text-right">
            <p className="text-[0.625rem] tracking-[0.14em] text-muted-foreground uppercase">Data</p>
            <p className="mt-0.5 text-sm">
              {new Date(order.createdAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })}
            </p>
          </div>
        </div>

        <ul className="divide-y divide-border px-5">
          {order.items.map((i) => (
            <li key={i.id} className="flex gap-3 py-4">
              <img src={i.imageUrl} alt={i.name} className="h-24 w-20 shrink-0 object-cover" />
              <div className="min-w-0 flex-1">
                <p className="text-[0.625rem] tracking-[0.14em] text-muted-foreground uppercase">{i.brand}</p>
                <p className="mt-0.5 text-sm font-medium">{i.name}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {i.size ? `Tam. ${i.size} · ` : ""}Qtd. {i.qty}
                </p>
              </div>
              <span className="text-sm">{brl(i.unitPriceCents * i.qty)}</span>
            </li>
          ))}
        </ul>

        <dl className="space-y-2 border-t border-border px-5 py-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd>{brl(order.subtotalCents)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Frete</dt>
            <dd>{order.shippingCents === 0 ? <span className="text-accent-strong">Grátis</span> : brl(order.shippingCents)}</dd>
          </div>
          <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
            <dt>Total</dt>
            <dd>{brl(order.totalCents)}</dd>
          </div>
        </dl>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="border border-border bg-card p-5">
          <h2 className="eyebrow mb-2 text-muted-foreground">Entrega</h2>
          <p className="text-sm leading-relaxed">
            {order.customerName}
            <br />
            {order.shipStreet}, {order.shipNumber}
            {order.shipComplement ? ` — ${order.shipComplement}` : ""}
            <br />
            {order.shipDistrict} · {order.shipCity} / {order.shipState}
            <br />
            CEP {order.shipCep}
          </p>
        </div>
        <div className="border border-border bg-card p-5">
          <h2 className="eyebrow mb-2 text-muted-foreground">Pagamento</h2>
          <p className="text-sm leading-relaxed">
            {order.paymentProvider === "stripe" ? "Cartão (Stripe)" : order.paymentProvider === "mercadopago" ? "Mercado Pago" : "Não iniciado"}
            <br />
            <span className="text-muted-foreground">Situação: {ORDER_STATUS_LABEL[order.status]}</span>
          </p>
          <p className="mt-3 text-[0.6875rem] leading-relaxed text-muted-foreground">
            Os dados do cartão são digitados no site do provedor e não passam pela loja.
          </p>
        </div>
      </div>
    </main>
  );
}
