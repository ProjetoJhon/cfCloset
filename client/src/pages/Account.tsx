import { useEffect, useState, type FormEvent } from "react";
import { Link } from "wouter";
import {
  CreditCard,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Package,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { brl, ORDER_STATUS_LABEL } from "@shared/catalog";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/errors";

type ProfileForm = {
  name: string;
  phone: string;
  document: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
};

type CardForm = {
  label: string;
  brand: string;
  last4: string;
  expMonth: string;
  expYear: string;
  holderName: string;
};

const EMPTY_PROFILE: ProfileForm = {
  name: "",
  phone: "",
  document: "",
  cep: "",
  street: "",
  number: "",
  complement: "",
  district: "",
  city: "",
  state: "",
};

const EMPTY_CARD: CardForm = {
  label: "",
  brand: "Visa",
  last4: "",
  expMonth: "",
  expYear: "",
  holderName: "",
};

const BRANDS = ["Visa", "Mastercard", "Elo", "American Express", "Hipercard", "Outro"];

function Field({
  id,
  label,
  value,
  onChange,
  ...props
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
} & Omit<React.ComponentProps<"input">, "value" | "onChange" | "id">) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} {...props} />
    </div>
  );
}

function Section({
  id,
  title,
  description,
  icon,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border border-border bg-card p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-accent-strong">{icon}</span>
        <div>
          <h2 className="font-display text-2xl">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Feedback({ ok, message }: { ok: boolean; message: string }) {
  return (
    <p className={cn("text-sm", ok ? "text-accent-strong" : "text-destructive")} role="status">
      {message}
    </p>
  );
}

export default function Account() {
  const { user, logout } = useAuth();
  const utils = trpc.useUtils();
  const isStaff = user?.role === "admin" || user?.role === "master";

  const profile = trpc.profile.get.useQuery(undefined, { enabled: Boolean(user) });
  const orders = trpc.orders.mine.useQuery(undefined, { enabled: Boolean(user) });
  const cards = trpc.cards.list.useQuery(undefined, { enabled: Boolean(user) });
  const emailStatus = trpc.auth.emailStatus.useQuery(undefined, { enabled: Boolean(user) });

  const updateProfile = trpc.profile.update.useMutation();
  const changePassword = trpc.auth.changePassword.useMutation();
  const createCard = trpc.cards.create.useMutation();
  const removeCard = trpc.cards.remove.useMutation();
  const setDefaultCard = trpc.cards.setDefault.useMutation();
  const resendVerification = trpc.auth.resendVerification.useMutation();

  const [emailMsg, setEmailMsg] = useState<{ ok: boolean; text: string; link?: string } | null>(null);

  const [form, setForm] = useState<ProfileForm>(EMPTY_PROFILE);
  const [profileMsg, setProfileMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [password, setPassword] = useState({ current: "", next: "", confirm: "" });
  const [passwordMsg, setPasswordMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [cardForm, setCardForm] = useState<CardForm>(EMPTY_CARD);
  const [showCardForm, setShowCardForm] = useState(false);
  const [cardMsg, setCardMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingCard, setSavingCard] = useState(false);

  useEffect(() => {
    if (!profile.data) return;
    const p = profile.data.profile;
    setForm({
      name: profile.data.user.name ?? "",
      phone: p?.phone ?? "",
      document: p?.document ?? "",
      cep: p?.cep ?? "",
      street: p?.street ?? "",
      number: p?.number ?? "",
      complement: p?.complement ?? "",
      district: p?.district ?? "",
      city: p?.city ?? "",
      state: p?.state ?? "",
    });
  }, [profile.data]);

  const paidOrders =
    orders.data?.filter((o) => ["paid", "shipped", "delivered"].includes(o.status)) ?? [];
  const totalSpent = paidOrders.reduce((sum, o) => sum + o.totalCents, 0);

  function setField<K extends keyof ProfileForm>(key: K, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function onSaveProfile(e: FormEvent) {
    e.preventDefault();
    setProfileMsg(null);
    setSavingProfile(true);
    try {
      await updateProfile.mutateAsync(form);
      await Promise.all([utils.profile.get.invalidate(), utils.auth.me.invalidate()]);
      setProfileMsg({ ok: true, text: "Dados atualizados." });
    } catch (err) {
      setProfileMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Não foi possível salvar seus dados.",
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function onChangePassword(e: FormEvent) {
    e.preventDefault();
    setPasswordMsg(null);
    if (password.next !== password.confirm) {
      setPasswordMsg({ ok: false, text: "A confirmação não confere com a nova senha." });
      return;
    }
    setSavingPassword(true);
    try {
      await changePassword.mutateAsync({
        currentPassword: password.current,
        newPassword: password.next,
      });
      setPassword({ current: "", next: "", confirm: "" });
      setPasswordMsg({ ok: true, text: "Senha alterada com sucesso." });
    } catch (err) {
      setPasswordMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Não foi possível alterar a senha.",
      });
    } finally {
      setSavingPassword(false);
    }
  }

  async function onAddCard(e: FormEvent) {
    e.preventDefault();
    setCardMsg(null);
    setSavingCard(true);
    try {
      await createCard.mutateAsync({
        label: cardForm.label,
        brand: cardForm.brand,
        last4: cardForm.last4.replace(/\D/g, ""),
        expMonth: Number(cardForm.expMonth),
        expYear: Number(cardForm.expYear),
        holderName: cardForm.holderName,
      });
      setCardForm(EMPTY_CARD);
      setShowCardForm(false);
      await utils.cards.list.invalidate();
      setCardMsg({ ok: true, text: "Cartão adicionado." });
    } catch (err) {
      setCardMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Não foi possível salvar o cartão.",
      });
    } finally {
      setSavingCard(false);
    }
  }

  async function onRemoveCard(id: string) {
    if (!window.confirm("Remover este cartão?")) return;
    setCardMsg(null);
    try {
      await removeCard.mutateAsync({ id });
      await utils.cards.list.invalidate();
      setCardMsg({ ok: true, text: "Cartão removido." });
    } catch (err) {
      setCardMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Não foi possível remover o cartão.",
      });
    }
  }

  async function onSetDefaultCard(id: string) {
    setCardMsg(null);
    try {
      await setDefaultCard.mutateAsync({ id });
      await utils.cards.list.invalidate();
      setCardMsg({ ok: true, text: "Cartão principal atualizado." });
    } catch (err) {
      setCardMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Não foi possível atualizar o cartão.",
      });
    }
  }

  async function onResendVerification() {
    setEmailMsg(null);
    try {
      const result = await resendVerification.mutateAsync();
      await utils.auth.emailStatus.invalidate();
      setEmailMsg({ ok: result.sent, text: result.message, link: result.previewUrl });
    } catch (err) {
      setEmailMsg({ ok: false, text: errorMessage(err, "Não foi possível reenviar o e-mail agora.") });
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-6">
        <div>
          <p className="eyebrow text-accent-strong">Minha conta</p>
          <h1 className="mt-1.5 font-display text-3xl lg:text-4xl">{user?.name ?? "Olá"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{user?.email}</p>
          {profile.data && (
            <p className="mt-1 text-xs text-muted-foreground">
              Cliente desde{" "}
              {new Date(profile.data.user.createdAt).toLocaleDateString("pt-BR", {
                month: "long",
                year: "numeric",
              })}
            </p>
          )}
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

      <nav className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-xs tracking-wide uppercase">
        {[
          ["dados", "Meus dados"],
          ["endereco", "Endereço"],
          ["seguranca", "Segurança"],
          ["cartoes", "Cartões"],
          ["pedidos", "Pedidos"],
        ].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="text-muted-foreground hover:text-foreground">
            {label}
          </a>
        ))}
      </nav>

      {emailStatus.data && !emailStatus.data.verified && (
        <div className="mt-5 border border-accent/40 bg-card px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <Mail className="mt-0.5 h-5 w-5 shrink-0 text-accent-strong" />
              <div className="min-w-0">
                <p className="text-sm font-medium">Confirme seu e-mail</p>
                <p className="text-sm text-muted-foreground">
                  Enviamos um link para <strong className="text-foreground">{emailStatus.data.email}</strong>.
                  Sua conta já está liberada — a confirmação serve para validar o endereço e receber avisos.
                </p>
                {emailMsg && (
                  <p className={cn("mt-1 text-sm", emailMsg.ok ? "text-accent-strong" : "text-destructive")}>
                    {emailMsg.text}
                    {emailMsg.link && (
                      <>
                        {" "}
                        <a href={emailMsg.link} className="break-all underline">
                          Abrir link de teste
                        </a>
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void onResendVerification()}
              disabled={resendVerification.isPending}
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              {resendVerification.isPending ? "Reenviando…" : "Reenviar e-mail"}
            </Button>
          </div>
        </div>
      )}

      <div className="mt-8 space-y-6">
        <Section
          id="dados"
          title="Meus dados"
          description="Nome e contato usados nos pedidos e no atendimento."
          icon={<UserIcon className="h-5 w-5" strokeWidth={1.5} />}
        >
          <form onSubmit={onSaveProfile} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                id="name"
                label="Nome completo"
                value={form.name}
                onChange={(v) => setField("name", v)}
                autoComplete="name"
                required
                minLength={2}
              />
              <div className="space-y-1.5">
                <Label htmlFor="email">E-mail</Label>
                <Input id="email" value={user?.email ?? ""} disabled />
                <p className="text-[0.6875rem] text-muted-foreground">
                  O e-mail de acesso não pode ser alterado por aqui.
                </p>
              </div>
              <Field
                id="phone"
                label="Telefone / WhatsApp"
                value={form.phone}
                onChange={(v) => setField("phone", v)}
                autoComplete="tel"
                placeholder="(11) 99999-9999"
              />
              <Field
                id="document"
                label="CPF"
                value={form.document}
                onChange={(v) => setField("document", v)}
                placeholder="000.000.000-00"
              />
            </div>
            {profileMsg && <Feedback ok={profileMsg.ok} message={profileMsg.text} />}
            <Button type="submit" disabled={savingProfile}>
              {savingProfile ? "Salvando…" : "Salvar dados"}
            </Button>
          </form>
        </Section>

        <Section
          id="endereco"
          title="Endereço de entrega"
          description="Preenchemos o checkout com estes dados."
          icon={<MapPin className="h-5 w-5" strokeWidth={1.5} />}
        >
          <form onSubmit={onSaveProfile} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-6">
              <div className="sm:col-span-2">
                <Field
                  id="cep"
                  label="CEP"
                  value={form.cep}
                  onChange={(v) => setField("cep", v)}
                  autoComplete="postal-code"
                  placeholder="00000-000"
                />
              </div>
              <div className="sm:col-span-4">
                <Field
                  id="street"
                  label="Rua / avenida"
                  value={form.street}
                  onChange={(v) => setField("street", v)}
                  autoComplete="address-line1"
                />
              </div>
              <div className="sm:col-span-2">
                <Field
                  id="number"
                  label="Número"
                  value={form.number}
                  onChange={(v) => setField("number", v)}
                  autoComplete="address-line2"
                />
              </div>
              <div className="sm:col-span-4">
                <Field
                  id="complement"
                  label="Complemento"
                  value={form.complement}
                  onChange={(v) => setField("complement", v)}
                  placeholder="Apto, bloco, referência"
                />
              </div>
              <div className="sm:col-span-2">
                <Field
                  id="district"
                  label="Bairro"
                  value={form.district}
                  onChange={(v) => setField("district", v)}
                />
              </div>
              <div className="sm:col-span-3">
                <Field
                  id="city"
                  label="Cidade"
                  value={form.city}
                  onChange={(v) => setField("city", v)}
                  autoComplete="address-level2"
                />
              </div>
              <div className="sm:col-span-1">
                <Field
                  id="state"
                  label="UF"
                  value={form.state}
                  onChange={(v) => setField("state", v.toUpperCase().slice(0, 2))}
                  maxLength={2}
                  placeholder="SP"
                />
              </div>
            </div>
            {profileMsg && <Feedback ok={profileMsg.ok} message={profileMsg.text} />}
            <Button type="submit" disabled={savingProfile}>
              {savingProfile ? "Salvando…" : "Salvar endereço"}
            </Button>
          </form>
        </Section>

        <Section
          id="seguranca"
          title="Segurança"
          description="Troque a senha da sua conta quando quiser."
          icon={<Lock className="h-5 w-5" strokeWidth={1.5} />}
        >
          <form onSubmit={onChangePassword} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                id="current-password"
                label="Senha atual"
                type="password"
                value={password.current}
                onChange={(v) => setPassword((p) => ({ ...p, current: v }))}
                autoComplete="current-password"
                required
              />
              <Field
                id="new-password"
                label="Nova senha"
                type="password"
                value={password.next}
                onChange={(v) => setPassword((p) => ({ ...p, next: v }))}
                autoComplete="new-password"
                minLength={8}
                required
              />
              <Field
                id="confirm-password"
                label="Confirmar nova senha"
                type="password"
                value={password.confirm}
                onChange={(v) => setPassword((p) => ({ ...p, confirm: v }))}
                autoComplete="new-password"
                minLength={8}
                required
              />
            </div>
            {passwordMsg && <Feedback ok={passwordMsg.ok} message={passwordMsg.text} />}
            <Button type="submit" disabled={savingPassword}>
              {savingPassword ? "Alterando…" : "Alterar senha"}
            </Button>
          </form>
        </Section>

        <Section
          id="cartoes"
          title="Meus cartões"
          description="Referências para você escolher com qual cartão pagar. O número completo e o CVV nunca são armazenados."
          icon={<CreditCard className="h-5 w-5" strokeWidth={1.5} />}
        >
          <div className="space-y-4">
            {cards.isLoading ? (
              <p className="text-sm text-muted-foreground">Carregando cartões…</p>
            ) : !cards.data || cards.data.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhum cartão cadastrado. Você pode salvar uma referência com bandeira e os 4
                últimos dígitos — o pagamento continua sendo feito no ambiente seguro do provedor.
              </p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {cards.data.map((card) => (
                  <li key={card.id} className="border border-border bg-background p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="flex items-center gap-2 font-medium">
                          {card.label || card.brand}
                          {card.isDefault && (
                            <span className="border border-accent/50 px-1.5 py-0.5 text-[0.5625rem] tracking-wide text-accent-strong uppercase">
                              principal
                            </span>
                          )}
                        </p>
                        <p className="mt-1 font-mono text-sm text-muted-foreground">
                          {card.brand} •••• {card.last4}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {card.holderName}
                          {card.expMonth && card.expYear
                            ? ` · ${String(card.expMonth).padStart(2, "0")}/${String(card.expYear).slice(-2)}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex gap-1">
                        {!card.isDefault && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="Tornar principal"
                            onClick={() => void onSetDefaultCard(card.id)}
                          >
                            <Star className="h-4 w-4" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          title="Remover cartão"
                          onClick={() => void onRemoveCard(card.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {cardMsg && <Feedback ok={cardMsg.ok} message={cardMsg.text} />}

            {showCardForm ? (
              <form onSubmit={onAddCard} className="space-y-4 border border-dashed border-border p-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    id="card-label"
                    label="Apelido"
                    value={cardForm.label}
                    onChange={(v) => setCardForm((c) => ({ ...c, label: v }))}
                    placeholder="Cartão do dia a dia"
                    required
                  />
                  <div className="space-y-1.5">
                    <Label htmlFor="card-brand">Bandeira</Label>
                    <select
                      id="card-brand"
                      value={cardForm.brand}
                      onChange={(e) => setCardForm((c) => ({ ...c, brand: e.target.value }))}
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-sm focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {BRANDS.map((brand) => (
                        <option key={brand} value={brand}>
                          {brand}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Field
                    id="card-holder"
                    label="Nome impresso no cartão"
                    value={cardForm.holderName}
                    onChange={(v) => setCardForm((c) => ({ ...c, holderName: v }))}
                    autoComplete="cc-name"
                    required
                  />
                  <Field
                    id="card-last4"
                    label="Últimos 4 dígitos"
                    value={cardForm.last4}
                    onChange={(v) =>
                      setCardForm((c) => ({ ...c, last4: v.replace(/\D/g, "").slice(0, 4) }))
                    }
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="1234"
                    required
                  />
                  <Field
                    id="card-month"
                    label="Mês de validade"
                    value={cardForm.expMonth}
                    onChange={(v) =>
                      setCardForm((c) => ({ ...c, expMonth: v.replace(/\D/g, "").slice(0, 2) }))
                    }
                    inputMode="numeric"
                    maxLength={2}
                    placeholder="12"
                    required
                  />
                  <Field
                    id="card-year"
                    label="Ano de validade"
                    value={cardForm.expYear}
                    onChange={(v) =>
                      setCardForm((c) => ({ ...c, expYear: v.replace(/\D/g, "").slice(0, 4) }))
                    }
                    inputMode="numeric"
                    maxLength={4}
                    placeholder={String(new Date().getFullYear() + 1)}
                    required
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Digite apenas os 4 últimos dígitos. Nunca pedimos o número completo nem o código
                  de segurança.
                </p>
                <div className="flex gap-2">
                  <Button type="submit" disabled={savingCard}>
                    {savingCard ? "Salvando…" : "Salvar cartão"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setShowCardForm(false);
                      setCardForm(EMPTY_CARD);
                    }}
                  >
                    Cancelar
                  </Button>
                </div>
              </form>
            ) : (
              <Button type="button" variant="outline" onClick={() => setShowCardForm(true)}>
                <CreditCard className="mr-2 h-4 w-4" /> Adicionar cartão
              </Button>
            )}
          </div>
        </Section>

        <Section
          id="pedidos"
          title="Meus pedidos"
          description="Acompanhe pagamento e entrega de cada compra."
          icon={<Package className="h-5 w-5" strokeWidth={1.5} />}
        >
          {orders.data && orders.data.length > 0 && (
            <div className="mb-4 grid gap-3 sm:grid-cols-3">
              <div className="border border-border bg-background p-3">
                <p className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
                  Pedidos
                </p>
                <p className="mt-1 font-display text-xl">{orders.data.length}</p>
              </div>
              <div className="border border-border bg-background p-3">
                <p className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
                  Pagos
                </p>
                <p className="mt-1 font-display text-xl">{paidOrders.length}</p>
              </div>
              <div className="border border-border bg-background p-3">
                <p className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
                  Total pago
                </p>
                <p className="mt-1 font-display text-xl">{brl(totalSpent)}</p>
              </div>
            </div>
          )}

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
                <li key={o.id} className="border border-border bg-background">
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
                        <img
                          key={i.id}
                          src={i.imageUrl}
                          alt={i.name}
                          className="h-14 w-11 object-cover"
                        />
                      ))}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </main>
  );
}
