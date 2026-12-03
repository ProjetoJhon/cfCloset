import { createApiApp } from "../server/app";
import { ensureMasterAccount } from "../server/bootstrap";

const app = createApiApp();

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

export default {
  async fetch(request: Request): Promise<Response> {
    await ensureMasterAccount();
    return app.fetch(restoreRequestUrl(request));
  },
};
