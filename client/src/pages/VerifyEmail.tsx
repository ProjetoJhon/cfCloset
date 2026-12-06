import { useEffect, useRef, useState } from "react";
import { Link, useSearch } from "wouter";
import { CheckCircle2, MailWarning, RefreshCw } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";

type Phase = "idle" | "verifying" | "ok" | "error";

export default function VerifyEmail() {
  const search = useSearch();
  const token = new URLSearchParams(search).get("token")?.trim() ?? "";
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const resend = trpc.auth.resendVerification.useMutation();
  // Guarda o último token processado. Se o link for aberto de novo com outro
  // token na mesma aba, a verificação roda outra vez — mas o mesmo token (efeito
  // rodando duas vezes no StrictMode) não dispara duas requisições.
  const lastToken = useRef<string | null>(null);

  // Controlamos a tela por estado local em vez de `isPending`: assim nunca
  // ficamos presos em "Confirmando…" se a mutação falhar.
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");
  const [resendMessage, setResendMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!token || lastToken.current === token) return;
    lastToken.current = token;
    setPhase("verifying");
    setMessage("");
    utils.client.auth.verifyEmail
      .mutate({ token })
      .then((data) => {
        setMessage(data.message);
        setPhase("ok");
      })
      .catch((err: unknown) => {
        setMessage(
          errorMessage(
            err,
            "O link pode ter expirado ou já ter sido usado. Entre na sua conta e peça um novo e-mail de confirmação.",
          ),
        );
        setPhase("error");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <main className="mx-auto grid min-h-[70vh] max-w-5xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2">
      <div className="hidden aspect-[4/5] items-center justify-center overflow-hidden border border-border bg-secondary p-8 lg:flex">
        <img
          src="/products/logo-nova.jpg"
          alt="CF Closet"
          className="h-auto max-h-full w-full object-contain"
        />
      </div>

      <div className="mx-auto w-full max-w-md">
        <p className="eyebrow text-accent-strong">CF Closet</p>

        {!token ? (
          <State
            icon={<MailWarning className="h-6 w-6 text-destructive" />}
            title="Link incompleto"
            text="O endereço aberto não tem o código de confirmação. Copie o link inteiro do e-mail de boas-vindas e tente novamente."
          />
        ) : phase === "idle" || phase === "verifying" ? (
          <State
            icon={<RefreshCw className="h-6 w-6 animate-spin text-accent-strong" />}
            title="Confirmando seu e-mail…"
            text="Só um instante enquanto validamos o link."
          />
        ) : phase === "ok" ? (
          <State
            icon={<CheckCircle2 className="h-6 w-6 text-accent-strong" />}
            title="E-mail confirmado!"
            text={message}
          />
        ) : (
          <State
            icon={<MailWarning className="h-6 w-6 text-destructive" />}
            title="Não foi possível confirmar"
            text={message}
            tone="error"
          />
        )}

        {user && (
          <div className="mt-5">
            <Button
              variant="outline"
              onClick={async () => {
                setResendMessage(null);
                try {
                  const result = await resend.mutateAsync();
                  setResendMessage(
                    result.sent
                      ? result.message
                      : result.message + (result.previewUrl ? ` Link de teste: ${result.previewUrl}` : ""),
                  );
                } catch (e) {
                  setResendMessage(errorMessage(e, "Não foi possível reenviar o e-mail agora."));
                }
              }}
              disabled={resend.isPending}
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              {resend.isPending ? "Reenviando…" : "Reenviar e-mail de confirmação"}
            </Button>
            {resendMessage && <p className="mt-2 text-sm text-muted-foreground">{resendMessage}</p>}
          </div>
        )}

        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to={user ? "/minha-conta" : "/login"}>{user ? "Ir para minha conta" : "Entrar na loja"}</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/">Ver a loja</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}

function State({
  icon,
  title,
  text,
  tone = "ok",
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  tone?: "ok" | "error";
}) {
  return (
    <div className="mt-4 border border-border bg-card p-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5">{icon}</span>
        <div>
          <h1 className="font-display text-2xl">{title}</h1>
          <p className={tone === "error" ? "mt-2 text-sm text-destructive" : "mt-2 text-sm text-muted-foreground"}>
            {text}
          </p>
        </div>
      </div>
    </div>
  );
}
