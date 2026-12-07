import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildWelcomeEmailHtml,
  buildWelcomeEmailText,
  emailProvider,
  senderAddress,
  sendWelcomeEmail,
} from "./email";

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

describe("envio pela Resend", () => {
  const input = {
    to: "dono@exemplo.com",
    name: "Ana",
    verifyUrl: "https://loja/verify?token=abc",
    logoUrl: "https://loja/logo-nova.jpg",
    storeUrl: "https://loja",
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("usa o remetente de teste quando o domínio configurado não está verificado", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "");
    vi.stubEnv("RESEND_FROM_EMAIL", "CF Closet <contato@gmail.com>");
    vi.stubEnv("SMTP_FROM", "");
    vi.stubEnv("RESEND_FALLBACK_FROM", "");

    const sentFrom: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { from: string };
        sentFrom.push(body.from);
        if (sentFrom.length === 1) {
          return new Response(
            JSON.stringify({ message: "The gmail.com domain is not verified." }),
            { status: 403 },
          );
        }
        return new Response(JSON.stringify({ id: "email-123" }), { status: 200 });
      }),
    );

    await expect(sendWelcomeEmail(input)).resolves.toEqual({
      sent: true,
      provider: "resend",
      id: "email-123",
    });
    expect(sentFrom).toEqual([
      "CF Closet <contato@gmail.com>",
      "CF Closet <onboarding@resend.dev>",
    ]);
  });

  it("devolve sent:false (sem lançar) quando a API recusa o envio", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "CF Closet <a@a.com>");
    vi.stubEnv("RESEND_FROM_EMAIL", "");
    vi.stubEnv("SMTP_FROM", "");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "erro qualquer" }), { status: 500 })),
    );

    const result = await sendWelcomeEmail(input);
    expect(result.sent).toBe(false);
    expect(result.provider).toBe("resend");
    expect(result.error).toContain("500");
  });
});
