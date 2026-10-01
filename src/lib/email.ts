import "server-only";
import { Resend } from "resend";

// Cliente de e-mail transacional isolado: só este arquivo conhece o SDK do Resend. Se um dia a Naya tiver outro
// tipo de e-mail (ex.: convite de equipe), ele chama esta mesma função, não o SDK direto.
let client: Resend | null = null;
const resend = () => (client ??= new Resend(process.env.RESEND_API_KEY));

// Remetente configurável por variável de ambiente (decisão aprovada: não esperar o domínio nayaia.ai ser
// comprado/verificado). Em produção, trocar RESEND_FROM assim que o domínio estiver pronto — nenhum código muda.
const DEFAULT_FROM = "Naya.ia <onboarding@resend.dev>";

export type EmailResult = { ok: true; id: string | null } | { ok: false; error: string };

export async function sendEmail(to: string, subject: string, html: string): Promise<EmailResult> {
  if (!process.env.RESEND_API_KEY) return { ok: false, error: "RESEND_API_KEY não configurado" };
  const { data, error } = await resend().emails.send({ from: process.env.RESEND_FROM || DEFAULT_FROM, to, subject, html });
  if (error) return { ok: false, error: error.message || String(error) };
  return { ok: true, id: data?.id ?? null };
}
