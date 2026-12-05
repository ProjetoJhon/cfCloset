// Converte os erros do tRPC/Zod em uma frase legível em português.
//
// Erros de validação do Zod chegam como JSON (`[{"message":"..."}]`) e, se
// jogados crus na tela, assustam mais do que ajudam. Esta função extrai as
// mensagens, remove duplicatas e cai num texto amigável quando não há nada
// aproveitável.
export function errorMessage(error: unknown, fallback: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";

  if (!raw) return fallback;

  try {
    const parsed: unknown = JSON.parse(raw);
    const issues = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { issues?: unknown }).issues)
        ? (parsed as { issues: unknown[] }).issues
        : null;

    if (issues) {
      const messages = [
        ...new Set(
          issues
            .map((issue) =>
              issue && typeof issue === "object" && typeof (issue as { message?: unknown }).message === "string"
                ? (issue as { message: string }).message
                : "",
            )
            .filter(Boolean),
        ),
      ];
      if (messages.length > 0) return messages.join(" ");
    }

    if (parsed && typeof parsed === "object" && typeof (parsed as { message?: unknown }).message === "string") {
      return (parsed as { message: string }).message;
    }
  } catch {
    // Não era JSON: a mensagem do tRPC já está pronta.
  }

  return raw;
}
