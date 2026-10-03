import "server-only";
import { Resend } from "resend";
import { redirectFor, testModeFromEnv } from "@/lib/test-mode";

// Cliente de e-mail transacional isolado: só este arquivo conhece o SDK do Resend. Se um dia a Naya tiver outro
// tipo de e-mail (ex.: convite de equipe), ele chama esta mesma função, não o SDK direto.
let client: Resend | null = null;
const resend = () => (client ??= new Resend(process.env.RESEND_API_KEY));

// Remetente configurável por variável de ambiente (decisão aprovada: não esperar o domínio nayaia.ai ser
// comprado/verificado). Em produção, trocar RESEND_FROM assim que o domínio estiver pronto — nenhum código muda.
const DEFAULT_FROM = "Naya.ia <onboarding@resend.dev>";

export type EmailResult = { ok: true; id: string | null } | { ok: false; error: string };

// "opts" é para quem tem remetente próprio (E-mail Marketing: From/Reply-To da empresa, texto simples e cabeçalhos de
// descadastro). Sem opts, o comportamento é o de sempre (resumo diário).
export type EmailOptions = { from?: string; replyTo?: string; text?: string; headers?: Record<string, string>; idempotencyKey?: string; testLabel?: string };

export async function sendEmail(to: string, subject: string, html: string, opts: EmailOptions = {}): Promise<EmailResult> {
  if (!process.env.RESEND_API_KEY) return { ok: false, error: "RESEND_API_KEY não configurado" };
  // Modo teste: o e-mail vai para o dono do teste, com o destinatário original no assunto. Sem destino, não sai.
  const redirect = redirectFor(testModeFromEnv(), "email", to, opts.testLabel);
  if (redirect && !redirect.ok) return redirect;
  if (redirect?.ok) { subject = `${redirect.tag} ${subject}`; to = redirect.to; }
  const { data, error } = await resend().emails.send({
    from: opts.from || process.env.RESEND_FROM || DEFAULT_FROM, to, subject, html,
    ...(opts.text ? { text: opts.text } : {}), ...(opts.replyTo ? { replyTo: opts.replyTo } : {}), ...(opts.headers ? { headers: opts.headers } : {}),
  }, opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : undefined);
  if (error) return { ok: false, error: error.message || String(error) };
  return { ok: true, id: data?.id ?? null };
}
