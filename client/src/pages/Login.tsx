import { useState, type FormEvent } from "react";
import { Link, Redirect } from "wouter";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { LoginArt } from "./Signup";

export default function Login() {
  const { login, user } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
    <main className="mx-auto grid min-h-[70vh] max-w-5xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2">
      <LoginArt />

      <div className="mx-auto w-full max-w-sm">
        <p className="eyebrow text-accent-strong">CF Closet</p>
        <h1 className="mt-2 font-display text-3xl lg:text-4xl">Bem-vinda de volta</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Entre para acompanhar seus pedidos e finalizar compras mais rápido.
        </p>

        <form onSubmit={onSubmit} className="mt-7 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">E-mail</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Senha</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </div>
          {error && (
            <div className="space-y-1">
              <p className="text-sm text-destructive">{error}</p>
              <p className="text-sm text-muted-foreground">
                Ainda não tem conta?{" "}
                <Link to="/cadastro" className="text-foreground underline hover:text-accent-strong">
                  Criar agora
                </Link>
              </p>
            </div>
          )}
          <Button type="submit" className="w-full" size="lg" disabled={busy}>
            {busy ? "Entrando…" : "Entrar"}
          </Button>
        </form>

        <p className="mt-5 text-center text-sm text-muted-foreground">
          Ainda não tem conta?{" "}
          <Link to="/cadastro" className="text-foreground underline hover:text-accent-strong">
            Criar conta
          </Link>
        </p>
      </div>
    </main>
  );
}
