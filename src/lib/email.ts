import "server-only";
import { Resend } from "resend";
import { redirectFor, testModeFromEnv } from "@/lib/test-mode";
import { releaseEmailQuota, reserveEmailQuota } from "@/lib/email-quota";
import { quotaMessage, type QuotaScope } from "@/lib/email-quota-rules";

// Cliente de e-mail transacional isolado: só este arquivo conhece o SDK do Resend. Se um dia a Naya tiver outro
// tipo de e-mail (ex.: convite de equipe), ele chama esta mesma função, não o SDK direto.
let client: Resend | null = null;
const resend = () => (client ??= new Resend(process.env.RESEND_API_KEY));

// Remetente configurável por variável de ambiente (decisão aprovada: não esperar o domínio nayaia.ai ser
// comprado/verificado). Em produção, trocar RESEND_FROM assim que o domínio estiver pronto — nenhum código muda.
const DEFAULT_FROM = "Naya.ia <onboarding@resend.dev>";

// transient = erro temporário do Resend (5xx ou limite de ritmo 429): vale tentar de novo mais tarde. Cota diária/mensal
// esgotada também volta 429, mas não é temporária (só renova no outro dia): não conta.
// quota = a cota GLOBAL do Resend (F21) acabou: não é erro do envio, quem chama adia (fila) ou avisa (tela). Nada foi enviado.
export type EmailResult = { ok: true; id: string | null } | { ok: false; error: string; transient?: true; quota?: QuotaScope };

// "opts" é para quem tem remetente próprio (E-mail Marketing: From/Reply-To da empresa, texto simples e cabeçalhos de
// descadastro). Sem opts, o comportamento é o de sempre (resumo diário).
export type EmailOptions = { from?: string; replyTo?: string; text?: string; headers?: Record<string, string>; idempotencyKey?: string; testLabel?: string;
  // Marketing (máquinas, envio individual e teste): deixa uma reserva da cota global para o e-mail operacional (resumo, questionário).
  bulk?: boolean };

export function isTransientEmailError(e: { name?: string; statusCode?: number | null }): boolean {
  const status = e.statusCode ?? 0;
  if (status === 429) return e.name === "rate_limit_exceeded";
  return status >= 500;
}

export async function sendEmail(to: string, subject: string, html: string, opts: EmailOptions = {}): Promise<EmailResult> {
  if (!process.env.RESEND_API_KEY) return { ok: false, error: "RESEND_API_KEY não configurado" };
  // Modo teste: o e-mail vai para o dono do teste (assunto intacto). Sem destino, não sai.
  const redirect = redirectFor(testModeFromEnv(), "email", to, opts.testLabel);
  if (redirect && !redirect.ok) return redirect;
  if (redirect?.ok) { to = redirect.to; }
  // Cota global (F21): reserva ANTES de chamar o Resend, de forma atômica no banco; se o Resend recusar, devolve.
  const reservation = await reserveEmailQuota(opts.bulk ? "bulk" : "operational");
  if (!reservation.ok) return { ok: false, error: quotaMessage(reservation.scope), quota: reservation.scope };
  const { data, error } = await resend().emails.send({
    from: opts.from || process.env.RESEND_FROM || DEFAULT_FROM, to, subject, html,
    ...(opts.text ? { text: opts.text } : {}), ...(opts.replyTo ? { replyTo: opts.replyTo } : {}), ...(opts.headers ? { headers: opts.headers } : {}),
  }, opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : undefined);
  if (error) {
    if (reservation.reserved) await releaseEmailQuota();
    return { ok: false, error: error.message || String(error), ...(isTransientEmailError(error) ? { transient: true as const } : {}) };
  }
  return { ok: true, id: data?.id ?? null };
}
