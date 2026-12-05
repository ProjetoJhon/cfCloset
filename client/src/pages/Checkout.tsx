import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { Lock, ShieldCheck, AlertTriangle, ArrowLeft } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { useCart } from "@/lib/cart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { brl } from "@shared/catalog";
import { cn } from "@/lib/utils";

type Provider = "mercadopago" | "stripe";

export default function Checkout() {
  const { user, isLoading: authLoading } = useAuth();
  const { lines, clear } = useCart();
  const [, navigate] = useLocation();

  const [provider, setProvider] = useState<Provider>("mercadopago");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: user?.name ?? "",
    email: user?.email ?? "",
    phone: "",
    cep: "",
    street: "",
    number: "",
    complement: "",
    district: "",
    city: "",
    state: "",
  });

  const cartQuery = trpc.catalog.resolveCart.useQuery(
    { items: lines.map((l) => ({ productId: l.productId, qty: l.qty, size: l.size })) },
    { enabled: lines.length > 0 },
  );
  const methods = trpc.orders.paymentMethods.useQuery();
  const checkout = trpc.orders.checkout.useMutation();
  const profile = trpc.profile.get.useQuery(undefined, { enabled: Boolean(user) });

  const data = cartQuery.data;

  // Preenche nome, contato e endereço salvos no perfil. Só entra em campos
  // vazios, então nunca apaga o que a pessoa acabou de digitar.
  useEffect(() => {
    if (!user) return;
    const p = profile.data?.profile;
    setForm((f) => ({
      ...f,
      name: f.name || user.name || "",
      email: f.email || user.email,
      phone: f.phone || p?.phone || "",
      cep: f.cep || p?.cep || "",
      street: f.street || p?.street || "",
      number: f.number || p?.number || "",
      complement: f.complement || p?.complement || "",
      district: f.district || p?.district || "",
      city: f.city || p?.city || "",
      state: f.state || p?.state || "",
    }));
  }, [user, profile.data]);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!data || data.lines.length === 0) {
      setError("Sua sacola está vazia.");
      return;
    }
    setBusy(true);
    try {
      const res = await checkout.mutateAsync({
        items: lines.map((l) => ({ productId: l.productId, qty: l.qty, size: l.size })),
        customer: { name: form.name, email: form.email, phone: form.phone },
        shipping: {
          cep: form.cep,
          street: form.street,
          number: form.number,
          complement: form.complement,
          district: form.district,
          city: form.city,
          state: form.state.toUpperCase(),
        },
        provider,
        origin: window.location.origin,
      });
      // O carrinho só é limpo depois que o pedido existe no servidor.
      clear();
      window.location.href = res.redirectUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível iniciar o pagamento.");
      setBusy(false);
    }
  }

  if (authLoading) {
    return <main className="mx-auto max-w-3xl px-4 py-20 text-center text-sm text-muted-foreground">Carregando…</main>;
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <Lock className="mx-auto h-8 w-8 text-muted-foreground" strokeWidth={1.25} />
        <h1 className="mt-4 font-display text-3xl">Entre para finalizar</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Precisamos da sua conta para registrar o pedido e você acompanhar a entrega.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Button asChild>
            <Link to="/login">Entrar</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/cadastro">Criar conta</Link>
          </Button>
        </div>
      </main>
    );
  }

  if (lines.length === 0) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="font-display text-3xl">Sua sacola está vazia</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Adicione uma peça para continuar para o pagamento.
        </p>
        <Button asChild className="mt-6">
          <Link to="/categoria/novidades">Ver novidades</Link>
        </Button>
      </main>
    );
  }

  const configured = methods.data?.configured ?? false;
  const available = methods.data?.providers ?? [];

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-12">
      <button onClick={() => navigate("/")} className="mb-6 flex items-center gap-1.5 text-xs text-muted-foreground hover:text-accent-strong">
        <ArrowLeft className="h-3.5 w-3.5" /> Continuar comprando
      </button>

      <h1 className="font-display text-3xl lg:text-4xl">Finalizar compra</h1>

      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_380px]">
        <form onSubmit={onSubmit} className="space-y-8">
          {/* Dados */}
          <section>
            <h2 className="eyebrow mb-4 text-muted-foreground">1 · Seus dados</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="name">Nome completo</Label>
                <Input id="name" value={form.name} onChange={(e) => set("name", e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email">E-mail</Label>
                <Input id="email" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="phone">Telefone / WhatsApp</Label>
                <Input id="phone" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="(11) 99999-9999" required />
              </div>
            </div>
          </section>

          {/* Entrega */}
          <section>
            <h2 className="eyebrow mb-4 text-muted-foreground">2 · Endereço de entrega</h2>
            <div className="grid gap-4 sm:grid-cols-6">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="cep">CEP</Label>
                <Input id="cep" value={form.cep} onChange={(e) => set("cep", e.target.value)} placeholder="00000-000" required />
              </div>
              <div className="space-y-1.5 sm:col-span-4">
                <Label htmlFor="street">Rua / Avenida</Label>
                <Input id="street" value={form.street} onChange={(e) => set("street", e.target.value)} required />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="number">Número</Label>
                <Input id="number" value={form.number} onChange={(e) => set("number", e.target.value)} required />
              </div>
              <div className="space-y-1.5 sm:col-span-4">
                <Label htmlFor="complement">Complemento (opcional)</Label>
                <Input id="complement" value={form.complement} onChange={(e) => set("complement", e.target.value)} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="district">Bairro</Label>
                <Input id="district" value={form.district} onChange={(e) => set("district", e.target.value)} required />
              </div>
              <div className="space-y-1.5 sm:col-span-3">
                <Label htmlFor="city">Cidade</Label>
                <Input id="city" value={form.city} onChange={(e) => set("city", e.target.value)} required />
              </div>
              <div className="space-y-1.5 sm:col-span-1">
                <Label htmlFor="state">UF</Label>
                <Input id="state" value={form.state} onChange={(e) => set("state", e.target.value.toUpperCase().slice(0, 2))} maxLength={2} required />
              </div>
            </div>
          </section>

          {/* Pagamento */}
          <section>
            <h2 className="eyebrow mb-4 text-muted-foreground">3 · Pagamento</h2>

            {!configured ? (
              <div className="flex gap-3 border border-destructive/40 bg-destructive/5 p-4">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div className="text-sm">
                  <p className="font-medium text-destructive">Pagamento não configurado</p>
                  <p className="mt-1 text-muted-foreground">
                    A loja ainda não tem uma chave de pagamento ativa, então nenhuma cobrança pode ser
                    feita. O pedido pode ser registrado como pendente, mas não será cobrado nem
                    confirmado até a chave ser configurada em Web Admin → Secrets.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {available.includes("mercadopago") && (
                  <button
                    type="button"
                    onClick={() => setProvider("mercadopago")}
                    className={cn(
                      "flex w-full items-start gap-3 border p-4 text-left transition-colors",
                      provider === "mercadopago" ? "border-foreground bg-secondary/50" : "border-border hover:border-foreground/40",
                    )}
                  >
                    <span className={cn("mt-1 h-3.5 w-3.5 shrink-0 rounded-full border", provider === "mercadopago" ? "border-foreground bg-foreground" : "border-border")} />
                    <span>
                      <span className="block text-sm font-medium">Mercado Pago</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        Pix, cartão de crédito e boleto. Aprovação imediata no Pix.
                      </span>
                    </span>
                  </button>
                )}
                {available.includes("stripe") && (
                  <button
                    type="button"
                    onClick={() => setProvider("stripe")}
                    className={cn(
                      "flex w-full items-start gap-3 border p-4 text-left transition-colors",
                      provider === "stripe" ? "border-foreground bg-secondary/50" : "border-border hover:border-foreground/40",
                    )}
                  >
                    <span className={cn("mt-1 h-3.5 w-3.5 shrink-0 rounded-full border", provider === "stripe" ? "border-foreground bg-foreground" : "border-border")} />
                    <span>
                      <span className="block text-sm font-medium">Cartão de crédito (Stripe)</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        Cartões internacionais. Parcelamento conforme o emissor.
                      </span>
                    </span>
                  </button>
                )}
              </div>
            )}

            <div className="mt-4 flex items-start gap-2.5 border border-border bg-card p-3.5 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" />
              <p>
                Você será levado para a página segura do provedor para digitar os dados do pagamento.
                A CF Closet não recebe, não vê e não armazena o número do seu cartão.
              </p>
            </div>
          </section>

          {error && (
            <p className="border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>
          )}

          <Button type="submit" size="lg" className="w-full" disabled={busy || !configured}>
            {busy ? "Abrindo pagamento…" : `Ir para o pagamento · ${brl(data?.totalCents ?? 0)}`}
          </Button>
          {!configured && (
            <p className="text-center text-xs text-muted-foreground">
              O botão é liberado quando a loja configurar um provedor de pagamento.
            </p>
          )}
        </form>

        {/* Resumo */}
        <aside className="lg:sticky lg:top-28 lg:self-start">
          <div className="border border-border bg-card p-5">
            <h2 className="font-display text-xl">Resumo do pedido</h2>
            <ul className="mt-4 divide-y divide-border">
              {(data?.lines ?? []).map((l) => (
                <li key={`${l.productId}-${l.size}`} className="flex gap-3 py-3">
                  <img src={l.imageUrl} alt={l.name} className="h-20 w-16 shrink-0 object-cover" />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm">{l.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {l.size ? `Tam. ${l.size} · ` : ""}Qtd. {l.qty}
                    </p>
                  </div>
                  <span className="text-sm">{brl(l.lineTotalCents)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd>{brl(data?.subtotalCents ?? 0)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Frete</dt>
                <dd>{data && data.shippingCents === 0 ? <span className="text-accent-strong">Grátis</span> : brl(data?.shippingCents ?? 0)}</dd>
              </div>
              <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                <dt>Total</dt>
                <dd>{brl(data?.totalCents ?? 0)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[0.6875rem] leading-relaxed text-muted-foreground">
              Frete grátis em compras acima de R$ 299. Abaixo disso, R$ 19,90 fixos para todo o Brasil.
            </p>
          </div>
        </aside>
      </div>
    </main>
  );
}
