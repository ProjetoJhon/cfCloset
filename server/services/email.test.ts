import { afterEach, describe, expect, it, vi } from "vitest";

import { buildWelcomeEmailHtml, buildWelcomeEmailText, emailProvider, senderAddress } from "./email";

// O remetente e o provedor são lidos do ambiente na hora da chamada (não no
// import), então cada teste pode simular uma configuração diferente sem tocar
// no .env real.
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("provedor de e-mail", () => {
  it("sem chave nem SMTP, o provedor é none", () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("SMTP_HOST", "");
    expect(emailProvider()).toBe("none");
  });

  it("reconhece a Resend pela chave", () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("SMTP_HOST", "");
    expect(emailProvider()).toBe("resend");
  });

  it("cai para SMTP quando só o host está configurado", () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("SMTP_HOST", "smtp.exemplo.com");
    expect(emailProvider()).toBe("smtp");
  });
});

describe("remetente", () => {
  it("aceita RESEND_FROM_EMAIL", () => {
    vi.stubEnv("EMAIL_FROM", "");
    vi.stubEnv("RESEND_FROM_EMAIL", "CF Closet <contato@cfcloset.com>");
    vi.stubEnv("SMTP_FROM", "");
    expect(senderAddress()).toBe("CF Closet <contato@cfcloset.com>");
  });

  it("EMAIL_FROM tem prioridade sobre os demais nomes", () => {
    vi.stubEnv("EMAIL_FROM", "CF Closet <a@a.com>");
    vi.stubEnv("RESEND_FROM_EMAIL", "CF Closet <b@b.com>");
    vi.stubEnv("SMTP_FROM", "CF Closet <c@c.com>");
    expect(senderAddress()).toBe("CF Closet <a@a.com>");
  });

  it("sem nenhum remetente, devolve string vazia (erro explicado ao chamar)", () => {
    vi.stubEnv("EMAIL_FROM", "");
    vi.stubEnv("RESEND_FROM_EMAIL", "");
    vi.stubEnv("SMTP_FROM", "");
    expect(senderAddress()).toBe("");
  });
});

describe("conteúdo do e-mail de boas-vindas", () => {
  it("escapa o nome para não injetar HTML", () => {
    const html = buildWelcomeEmailHtml({
      to: "cliente@exemplo.com",
      name: "<script>alert(1)</script>",
      verifyUrl: "https://loja/verify?token=abc",
      logoUrl: "https://loja/logo-nova.jpg",
      storeUrl: "https://loja",
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("logo-nova.jpg");
  });

  it("gera a versão texto com o link de confirmação", () => {
    const text = buildWelcomeEmailText({
      to: "cliente@exemplo.com",
      name: "Ana",
      verifyUrl: "https://loja/verify?token=abc",
      logoUrl: "https://loja/logo-nova.jpg",
      storeUrl: "https://loja",
    });
    expect(text).toContain("Ana");
    expect(text).toContain("https://loja/verify?token=abc");
  });
});
