import type { UserRole } from "./constants.js";

// The identity contract every AuthProvider yields (DESIGN §5.1). Business code
// depends ONLY on this shape — never on HOW the user authenticated — which is
// what makes auth pluggable (local today, SSO later) with zero business-code
// churn. NOTE: no password_hash / provider-internal fields here on purpose.
export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
}

/** Resultado do cadastro. `welcomeEmail` diz se o e-mail de boas-vindas saiu e,
 *  em desenvolvimento, traz o link de confirmação para testar sem provedor. */
export interface SignupResult extends SessionUser {
  welcomeEmail?: {
    sent: boolean;
    provider: string;
    previewUrl?: string;
  };
}
