import type { Hono } from "hono";

/**
 * Restaura o pathname original quando a requisição chega via rewrite da Vercel
 * (`vercel.json` envia `/trpc/*`, `/api/*` e `/app-storage/*` para `/api/handler?__path=...`),
 * preservando query params, headers e stream do corpo bruto (necessário para
 * assinatura HMAC do Stripe).
 */
export function restoreRequestUrl(request: Request): Request {
  const url = new URL(request.url);
  const originalPath = url.searchParams.get("__path");
  if (!originalPath) return request;

  url.searchParams.delete("__path");
  url.pathname = originalPath.startsWith("/") ? originalPath : `/${originalPath}`;

  if (request.method === "GET" || request.method === "HEAD" || request.body === null) {
    return new Request(url.toString(), {
      method: request.method,
      headers: request.headers,
    });
  }

  return new Request(url.toString(), {
    method: request.method,
    headers: request.headers,
    body: request.body,
    duplex: "half",
  } as RequestInit);
}

/** Remove credenciais de uma mensagem antes de devolvê-la ao cliente. */
function redact(message: string): string {
  return message
    .replace(/postgres(ql)?:\/\/[^\s"']+/gi, "postgres://***")
    .replace(/(password|secret|token)=\S+/gi, "$1=***")
    .slice(0, 300);
}

// O app é importado sob demanda. Antes, um import estático fazia qualquer erro
// de carregamento (variável ausente, dependência faltando) virar o 500 opaco
// FUNCTION_INVOCATION_FAILED da Vercel, sem dizer o que aconteceu. Agora o erro
// é capturado e devolvido em JSON, com a credencial removida.
let appPromise: Promise<Hono> | null = null;

async function getApp(): Promise<Hono> {
  appPromise ??= (async () => {
    const [{ createApiApp }, { ensureMasterAccount }] = await Promise.all([
      import("../server/app.js"),
      import("../server/bootstrap.js"),
    ]);
    await ensureMasterAccount();
    return createApiApp();
  })().catch((error) => {
    appPromise = null; // permite nova tentativa na próxima invocação
    throw error;
  });
  return appPromise;
}

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      const app = await getApp();
      return await app.fetch(restoreRequestUrl(request));
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      const message = error instanceof Error ? error.message : String(error);
      // eslint-disable-next-line no-console
      console.error("[api] unhandled request error", error);
      return Response.json(
        { error: "internal_error", name, detail: redact(message) },
        { status: 500 },
      );
    }
  },
};
