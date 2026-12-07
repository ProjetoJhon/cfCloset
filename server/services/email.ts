// ── Envio de e-mail transacional (boas-vindas + confirmação) ────────────────
// Dois caminhos, escolhidos por variável de ambiente:
//
//   1. RESEND_API_KEY → API HTTPS da Resend (sem dependência extra, funciona
//      bem em serverless).
//   2. SMTP_HOST/SMTP_USER/SMTP_PASS → SMTP clássico via nodemailer
//      (Gmail com senha de app, Outlook, Zoho, hostgator…).
//
// Sem nenhum dos dois o cadastro CONTINUA funcionando (a conta já nasce
// liberada). O e-mail apenas não é entregue: o servidor registra no log o link
// de confirmação e a interface avisa que o envio ainda não foi configurado.
import nodemailer from "nodemailer";
import { env } from "../_core/env.js";

export interface WelcomeEmailInput {
  to: string;
  name: string;
  verifyUrl: string;
  logoUrl: string;
  storeUrl: string;
}

export type EmailProvider = "resend" | "smtp" | "none";

export interface EmailResult {
  sent: boolean;
  provider: EmailProvider;
  id?: string;
  error?: string;
}

export const STORE_INSTAGRAM = "@use.cfcloset_";
export const WELCOME_SUBJECT = "Bem-vinda à CF Closet — confirme seu e-mail";

function setting(name: string, fallback = ""): string {
  return env.config(name, fallback).trim();
}

/** Provedor efetivamente configurado no ambiente. */
export function emailProvider(): EmailProvider {
  if (setting("RESEND_API_KEY")) return "resend";
  if (setting("SMTP_HOST")) return "smtp";
  return "none";
}

/** Remetente. Resend exige um domínio verificado; SMTP costuma aceitar o
 *  próprio e-mail da conta. Sem remetente configurado não há como enviar — o
 *  chamador recebe uma mensagem explicando exatamente o que falta.
 *
 *  Aceita três nomes, nesta ordem: EMAIL_FROM (genérico), RESEND_FROM_EMAIL
 *  (nome usado no painel da Resend) e SMTP_FROM. */
export function senderAddress(): string {
  return setting("EMAIL_FROM") || setting("RESEND_FROM_EMAIL") || setting("SMTP_FROM");
}

/** Escapa texto que entra no HTML do e-mail. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildWelcomeEmailHtml(input: WelcomeEmailInput): string {
  const name = escapeHtml(input.name.trim() || "cliente");
  const verifyUrl = escapeHtml(input.verifyUrl);
  const logoUrl = escapeHtml(input.logoUrl);
  const storeUrl = escapeHtml(input.storeUrl);
  const year = new Date().getFullYear();

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${WELCOME_SUBJECT}</title>
  </head>
  <body style="margin:0;padding:0;background:#f4efe8;font-family:Arial,Helvetica,sans-serif;color:#2b2520;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
      Sua conta na CF Closet já está liberada. Confirme seu e-mail para completar o cadastro.
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe8;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4d9cc;">
            <tr>
              <td align="center" style="padding:30px 28px 10px;">
                <a href="${storeUrl}" target="_blank" rel="noreferrer" style="text-decoration:none;">
                  <img src="${logoUrl}" alt="CF Closet" width="140" style="display:block;width:140px;max-width:100%;height:auto;border:0;" />
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:10px 34px 0;text-align:center;">
                <p style="margin:0 0 10px;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#9a7b4f;">Bem-vinda à CF Closet</p>
                <h1 style="margin:0 0 16px;font-size:26px;line-height:1.25;font-weight:700;color:#2b2520;">Olá, ${name}!</h1>
                <p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:#5d554d;">
                  Sua conta foi criada e <strong style="color:#2b2520;">já está liberada</strong>.
                  Você pode entrar na loja agora mesmo com o e-mail e a senha que cadastrou.
                </p>
                <p style="margin:0;font-size:15px;line-height:1.65;color:#5d554d;">
                  Para completar o cadastro, confirme que este e-mail é seu:
                </p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:26px 34px;">
                <a href="${verifyUrl}" target="_blank" rel="noreferrer" style="display:inline-block;background:#2b2520;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;letter-spacing:0.5px;padding:14px 28px;border-radius:2px;">
                  Confirmar meu e-mail e acessar a loja
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:0 34px 26px;text-align:center;">
                <p style="margin:0 0 6px;font-size:12px;color:#8a7f73;">
                  Se o botão não funcionar, copie e cole este link no navegador:
                </p>
                <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all;">
                  <a href="${verifyUrl}" target="_blank" rel="noreferrer" style="color:#9a7b4f;">${verifyUrl}</a>
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 34px;border-top:1px solid #eee6dc;text-align:center;">
                <p style="margin:0 0 6px;font-size:13px;line-height:1.6;color:#5d554d;">
                  Dúvidas sobre tamanhos, peças ou pedidos? Fale com a gente no Instagram
                  <a href="https://www.instagram.com/use.cfcloset_/" target="_blank" rel="noreferrer" style="color:#9a7b4f;text-decoration:none;">${STORE_INSTAGRAM}</a>.
                </p>
                <p style="margin:0;font-size:11px;color:#a69a8d;">
                  CF Closet · moda feminina · ${year}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function buildWelcomeEmailText(input: WelcomeEmailInput): string {
  const name = input.name.trim() || "cliente";
  return [
    `Bem-vinda à CF Closet, ${name}!`,
    "",
    "Sua conta foi criada e já está liberada. Entre na loja com o e-mail e a senha que você cadastrou.",
    "",
    "Para completar o cadastro, confirme seu e-mail abrindo este link:",
    input.verifyUrl,
    "",
    `Dúvidas? Fale com a gente no Instagram ${STORE_INSTAGRAM}.`,
    "CF Closet · moda feminina",
  ].join("\n");
}

function configError(provider: EmailProvider): string {
  if (provider === "none") {
    return (
      "Envio de e-mail não configurado. Defina RESEND_API_KEY ou " +
      "SMTP_HOST/SMTP_USER/SMTP_PASS no ambiente para ativar o e-mail de boas-vindas."
    );
  }
  return (
    "Defina EMAIL_FROM (ou RESEND_FROM_EMAIL/SMTP_FROM) com o remetente do e-mail. " +
    "Na Resend o domínio do remetente precisa estar verificado."
  );
}

/** Envia o e-mail de boas-vindas. NUNCA lança: devolve `sent:false` com o
 *  motivo, para o cadastro não falhar por causa do provedor de e-mail. */
export async function sendWelcomeEmail(input: WelcomeEmailInput): Promise<EmailResult> {
  const provider = emailProvider();
  const from = senderAddress();

  if (provider === "none") {
    return { sent: false, provider, error: configError(provider) };
  }
  if (!from) {
    return { sent: false, provider, error: configError(provider) };
  }

  const html = buildWelcomeEmailHtml(input);
  const text = buildWelcomeEmailText(input);

  try {
    if (provider === "resend") {
      const post = async (sender: string) =>
        fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${setting("RESEND_API_KEY")}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ from: sender, to: [input.to], subject: WELCOME_SUBJECT, html, text }),
        });

      let res = await post(from);
      let body = res.ok ? "" : await res.text().catch(() => "");

      // Remetente com domínio ainda não verificado na Resend: a API recusa até
      // o envio para o dono da conta. Nesse caso tentamos UMA vez o remetente
      // de teste da Resend, para não perder a mensagem. Ele só entrega para o
      // e-mail dono da conta; para os clientes é preciso verificar um domínio.
      if (!res.ok && res.status === 403 && /domain is not verified/i.test(body)) {
        const fallback = setting("RESEND_FALLBACK_FROM", "CF Closet <onboarding@resend.dev>");
        if (fallback && fallback !== from) {
          res = await post(fallback);
          body = res.ok ? "" : await res.text().catch(() => "");
        }
      }

      if (!res.ok) {
        throw new Error(`Resend respondeu ${res.status}: ${body.slice(0, 300)}`);
      }
      const data = (await res.json().catch(() => ({}))) as { id?: unknown };
      return { sent: true, provider, id: typeof data.id === "string" ? data.id : undefined };
    }

    const port = Number(setting("SMTP_PORT", "587")) || 587;
    const secure = /^(1|true|yes)$/i.test(setting("SMTP_SECURE", "false"));
    const user = setting("SMTP_USER");
    const pass = setting("SMTP_PASS");
    const transporter = nodemailer.createTransport({
      host: setting("SMTP_HOST"),
      port,
      secure,
      auth: user ? { user, pass } : undefined,
    });
    const info = await transporter.sendMail({
      from,
      to: input.to,
      subject: WELCOME_SUBJECT,
      html,
      text,
    });
    return { sent: true, provider, id: info.messageId };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("[email] falha ao enviar o e-mail de boas-vindas", error);
    return {
      sent: false,
      provider,
      error: error instanceof Error ? error.message : "erro desconhecido ao enviar o e-mail",
    };
  }
}
