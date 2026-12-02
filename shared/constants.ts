// Shared client/server constants.

// Session cookie name is per-app (derived from APP_SLUG) so two apps served on
// the same host cannot clobber each other's session cookie (DESIGN #13). The
// server owns the authoritative value via env; this helper keeps client/server
// in agreement.
export function sessionCookieName(slug: string): string {
  return `app_session_${slug}`;
}

// 'user' = cliente da loja · 'admin' = catálogo + pedidos · 'master' = tudo,
// incluindo mudar o papel de outras contas.
export const USER_ROLES = ["user", "admin", "master"] as const;
export type UserRole = (typeof USER_ROLES)[number];
