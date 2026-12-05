import { useState, type FormEvent } from "react";
import { Link, Redirect } from "wouter";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function Signup() {
  const { signup, user } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setConflict(false);
    if (password.length < 8) {
      setError("A senha precisa ter ao menos 8 caracteres.");
      return;
    }
    setBusy(true);
    try {
      await signup(email, password, name);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível criar a conta.";
      setError(message);
      setConflict(/já tem conta|already registered/i.test(message));
    } finally {
      setBusy(false);
    }
  }

  if (user) return <Redirect to="/minha-conta" />;

  return (
    <main className="mx-auto grid min-h-[70vh] max-w-5xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2">
      <div className="hidden lg:block">
        <img
          src="/products/DgK4a-yRNq6.jpg"
          alt="CF Closet"
          className="aspect-[4/5] w-full object-cover"
        />
      </div>

      <div className="mx-auto w-full max-w-sm">
        <p className="eyebrow text-accent-strong">CF Closet</p>
        <h1 className="mt-2 font-display text-3xl lg:text-4xl">Criar sua conta</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Leva menos de um minuto. Seus pedidos ficam salvos para acompanhar a entrega.
        </p>

        <form onSubmit={onSubmit} className="mt-7 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="name">Nome</Label>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email">E-mail</Label>
            <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Senha</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
            <p className="text-[0.6875rem] text-muted-foreground">Mínimo de 8 caracteres.</p>
          </div>
          {error && (
            <div className="space-y-1">
              <p className="text-sm text-destructive">{error}</p>
              {conflict && (
                <p className="text-sm">
                  <Link to="/login" className="text-foreground underline hover:text-accent-strong">
                    Entrar na minha conta
                  </Link>
                </p>
              )}
            </div>
          )}
          <Button type="submit" className="w-full" size="lg" disabled={busy}>
            {busy ? "Criando conta…" : "Criar conta"}
          </Button>
        </form>

        <p className="mt-5 text-center text-sm text-muted-foreground">
          Já tem conta?{" "}
          <Link to="/login" className="text-foreground underline hover:text-accent-strong">
            Entrar
          </Link>
        </p>
      </div>
    </main>
  );
}
