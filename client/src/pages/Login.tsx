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

/** Ícone do Facebook (marca), sem dependência externa. */
function FacebookIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path
        fill="#1877F2"
        d="M24 12a12 12 0 1 0-13.88 11.85v-8.38H7.08V12h3.04V9.36c0-3 1.79-4.67 4.53-4.67 1.31 0 2.68.23 2.68.23v2.95h-1.51c-1.49 0-1.95.92-1.95 1.87V12h3.32l-.53 3.47h-2.79v8.38A12 12 0 0 0 24 12Z"
      />
    </svg>
  );
}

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
    <main className="mx-auto w-full max-w-[600px] px-4 pb-16 pt-10 sm:pt-14">
      {/* Logo solta no marfim, como na referência: mesma imagem, sem filtro
          nem mistura de cores (os pixels do arquivo ficam intactos). */}
      <img
        src="/products/logo-nova.jpg"
        alt="CF Closet"
        className="mx-auto mb-10 block w-full max-w-[452px] object-contain sm:mb-12"
      />

      <div className="mx-auto max-w-[520px]">
        <h1 className="text-center font-display text-4xl leading-tight sm:text-5xl">
          Entrar na sua conta
        </h1>
        <p className="mt-3 text-center text-base text-muted-foreground sm:text-lg">
          Seja bem-vinda ao CF Closet
        </p>

        <form onSubmit={onSubmit} className="mt-9 space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="email">E-mail</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="seu@email.com"
              className="h-14 rounded-lg bg-card px-4 text-base shadow-none"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="password">Senha</Label>
              <a
                href={BRAND.instagram}
                target="_blank"
                rel="noreferrer"
                title="Fale com a gente no Instagram para redefinir sua senha"
                className="text-sm font-medium text-primary underline-offset-4 hover:underline"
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
                className="h-14 rounded-lg bg-card px-4 pr-12 text-base shadow-none"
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

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button
            type="submit"
            className="h-14 w-full rounded-lg text-base"
            disabled={busy}
          >
            {busy ? "Entrando…" : "Entrar"}
          </Button>
        </form>

        <p className="my-6 text-center text-sm text-muted-foreground">ou</p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-disabled="true"
            title="Login com Google em breve"
            className="flex h-14 cursor-default items-center justify-center rounded-lg border border-input bg-card shadow-sm"
          >
            <GoogleIcon />
          </button>
          <button
            type="button"
            aria-disabled="true"
            title="Login com Facebook em breve"
            className="flex h-14 cursor-default items-center justify-center rounded-lg border border-input bg-card shadow-sm"
          >
            <FacebookIcon />
          </button>
        </div>

        <p className="mt-7 text-center text-sm text-muted-foreground">
          Ainda não tem conta?{" "}
          <Link
            to="/cadastro"
            className="font-medium text-foreground underline underline-offset-4 hover:text-accent-strong"
          >
            Cadastre-se
          </Link>
        </p>
      </div>
    </main>
  );
}
