import { useState, type FormEvent } from "react";
import { Link, Redirect } from "wouter";
import { Eye, EyeOff } from "lucide-react";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { BRAND } from "@shared/catalog";

/** Ícone do Google (marca), sem dependência externa. */
function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
      />
    </svg>
  );
}

/** Selos verdadeiros da loja (ver Chrome/Checkout/Home). */
const TRUST = ["Compra 100% Segura", "Frete Grátis acima de R$ 299", "Trocas em até 7 dias"];

export default function Login() {
  const { login, user } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (!email.trim()) {
      setError("Informe o e-mail da sua conta.");
      return;
    }
    if (!password) {
      setError("Informe sua senha.");
      return;
    }
    setBusy(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(errorMessage(err, "Não foi possível entrar. Tente novamente."));
    } finally {
      setBusy(false);
    }
  }

  if (user) return <Redirect to="/minha-conta" />;

  return (
    <main className="bg-background">
      {/* Coluna única centralizada. */}
      <div className="mx-auto flex w-full max-w-[560px] flex-col items-center px-5 pb-14 pt-12 sm:pb-16 sm:pt-16">
        {/* Logo solta no marfim, sem filtro: os pixels do arquivo ficam intactos. */}
        <img
          src="/products/logo-nova.png"
          alt="CF Closet | Moda Feminina"
          className="w-[180px] sm:w-[210px]"
        />

        <h1 className="mt-9 text-center font-display text-[2rem] leading-[1.08] text-primary sm:text-[2.6rem]">
          Seja bem-vinda ao CF Closet
        </h1>
        <p className="mt-3 max-w-[430px] text-center text-[0.95rem] leading-relaxed text-muted-foreground sm:text-base">
          Entre para descobrir novidades exclusivas e acompanhar seus pedidos
        </p>

        <p className="mt-6 rounded-full bg-primary px-5 py-2 text-center text-xs font-medium tracking-wide text-primary-foreground sm:text-[0.8125rem]">
          5% OFF pagando no Pix
        </p>

        <form onSubmit={onSubmit} className="mt-8 w-full space-y-5">
          <div className="space-y-2">
            <Label htmlFor="email" className="text-[0.8125rem] font-medium text-foreground/80">
              E-mail
            </Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="seu@email.com"
              className="h-12 rounded-lg border-input bg-card px-4 text-base shadow-none focus-visible:ring-1 focus-visible:ring-primary"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="password" className="text-[0.8125rem] font-medium text-foreground/80">
                Senha
              </Label>
              <a
                href={BRAND.instagram}
                target="_blank"
                rel="noreferrer"
                title="Fale com a gente no Instagram para redefinir sua senha"
                className="text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline"
              >
                Esqueceu a senha?
              </a>
            </div>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                placeholder="Sua senha"
                className="h-12 rounded-lg border-input bg-card px-4 pr-12 text-base shadow-none focus-visible:ring-1 focus-visible:ring-primary"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <Button
            type="submit"
            disabled={busy}
            className="h-12 w-full rounded-md text-[0.8rem] font-semibold tracking-[0.18em] uppercase shadow-lg shadow-primary/25"
          >
            {busy ? "Entrando…" : "Entrar na conta"}
          </Button>
        </form>

        <p className="mt-4 text-center text-sm text-foreground/85">
          Novo por aqui?{" "}
          <Link
            to="/cadastro"
            className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
          >
            Criar conta
          </Link>
        </p>

        <ul className="mt-9 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-center text-[0.7rem] text-muted-foreground sm:text-xs">
          {TRUST.map((item, i) => (
            <li key={item} className="flex items-center gap-2.5">
              {i > 0 && (
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
              )}
              <span>{item}</span>
            </li>
          ))}
        </ul>

        <button
          type="button"
          aria-disabled="true"
          title="Login com Google em breve"
          className="mt-7 inline-flex cursor-default items-center gap-2.5 text-sm font-medium text-foreground/75"
        >
          <GoogleIcon />
          Entrar com o Google
        </button>
      </div>
    </main>
  );
}
