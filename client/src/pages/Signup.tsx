import { useState, type FormEvent } from "react";
import { Link, Redirect } from "wouter";
import { CheckCircle2, Mail } from "lucide-react";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import type { SignupResult } from "@shared/types";

export default function Signup() {
  const { signup, user } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  // Evita o <Redirect> disparar no exato instante em que o cadastro dá certo —
  // queremos mostrar a confirmação e o aviso sobre o e-mail.
  const [showSuccess, setShowSuccess] = useState(false);
  const [result, setResult] = useState<SignupResult | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setConflict(false);

    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError("Informe um e-mail válido, como nome@exemplo.com.");
      return;
    }
    if (name.trim().length < 2) {
      setError("Informe seu nome (pelo menos 2 letras).");
      return;
    }
    if (password.length < 8) {
      setError("A senha precisa ter ao menos 8 caracteres. Use uma combinação de letras e números.");
      return;
    }

    setBusy(true);
    setShowSuccess(true);
    try {
      const created = await signup(cleanEmail, password, name.trim());
      setResult(created);
    } catch (err) {
      setShowSuccess(false);
      const message = errorMessage(err, "Não foi possível criar a conta. Tente novamente.");
      setError(message);
      setConflict(/já tem uma conta|já tem conta|already registered/i.test(message));
    } finally {
      setBusy(false);
    }
  }

  if (user && !showSuccess) return <Redirect to="/minha-conta" />;

  if (result) {
    const sent = result.welcomeEmail?.sent;
    return (
      <main className="mx-auto grid min-h-[70vh] max-w-5xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2">
        <LoginArt />

        <div className="mx-auto w-full max-w-md">
          <p className="eyebrow text-accent-strong">CF Closet</p>
          <h1 className="mt-2 font-display text-3xl lg:text-4xl">Sua conta está pronta!</h1>

          <div className="mt-6 border border-accent/40 bg-card p-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-accent-strong" />
              <div>
                <p className="font-medium">Acesso liberado</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Você já pode entrar com <strong className="text-foreground">{result.email}</strong> e a
                  senha que acabou de cadastrar.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 border border-border bg-card p-5">
            <div className="flex items-start gap-3">
              <Mail className="mt-0.5 h-5 w-5 shrink-0 text-accent-strong" />
              <div className="min-w-0">
                <p className="font-medium">E-mail de boas-vindas</p>
                {sent ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Enviamos a confirmação para o e-mail do seu cadastro:{" "}
                    <strong className="text-foreground">{result.email}</strong>. Abra a mensagem e clique no
                    link para confirmar. Se não chegar em alguns minutos, confira a caixa de spam.
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Sua conta já está liberada, mas o envio de e-mail ainda não está configurado neste
                    ambiente. Você pode confirmar depois na página da sua conta.
                  </p>
                )}
                {!sent && result.welcomeEmail?.previewUrl && (
                  <p className="mt-2 break-all text-xs">
                    Link de teste:{" "}
                    <a href={result.welcomeEmail.previewUrl} className="text-accent-strong underline">
                      {result.welcomeEmail.previewUrl}
                    </a>
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/minha-conta">Ir para minha conta</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/">Ver a loja</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto grid min-h-[70vh] max-w-5xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2">
      <LoginArt />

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

/** Painel de marca compartilhado pelas telas de entrar/cadastrar/confirmar.
 *  A logo NÃO recebe filtro/blend: mantém as cores originais. O passe-partout
 *  usa o mesmo branco do arquivo (#f6f6f8) para o fundo da logo desaparecer,
 *  e a moldura em degradê (branco → bege → dourado do site) + painel bege
 *  integram a peça à paleta sem tocar nos pixels da imagem. */
export function LoginArt() {
  return (
    <div className="relative hidden aspect-[4/5] items-center justify-center overflow-hidden border border-border bg-secondary p-8 lg:flex">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_30%,hsl(43_62%_47%/0.16),transparent_65%)]"
      />
      <div className="relative z-10 w-full bg-[linear-gradient(135deg,#ffffff_0%,hsl(36_25%_92%)_45%,hsl(43_62%_47%)_100%)] p-[3px] shadow-[0_1px_0_hsl(36_18%_86%)]">
        <div className="bg-[#f6f6f8] p-4">
          <img
            src="/products/logo-nova.jpg"
            alt="CF Closet"
            className="block w-full object-contain"
          />
        </div>
      </div>
    </div>
  );
}
