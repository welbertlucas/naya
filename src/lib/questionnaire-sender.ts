import "server-only";
import { formatFrom } from "@/lib/email-marketing-rules";
import { getSender, senderPolicy, senderProblem } from "@/lib/email-marketing";
import type { createClient } from "@/lib/supabase/server";

// De quem sai o e-mail do questionário: o remetente da empresa, se ele estiver configurado e válido; senão, o remetente padrão da Naya. A interface mostra qual dos
// dois está valendo, para ninguém achar que o e-mail saiu do domínio da empresa quando não saiu.
export type EmailSender = { own: boolean; address: string; from?: string; replyTo?: string };

export async function emailSender(db: Awaited<ReturnType<typeof createClient>>, clientId: string, slug: string): Promise<EmailSender> {
  const sender = await getSender(db, clientId);
  if (sender?.from_address && sender.from_name && !senderProblem(sender, senderPolicy(), slug)) {
    return { own: true, address: sender.from_address, from: formatFrom(sender.from_name, sender.from_address), replyTo: sender.reply_to ?? undefined };
  }
  const fallback = process.env.RESEND_FROM || "Naya.ia <onboarding@resend.dev>";
  return { own: false, address: fallback.match(/<([^>]+)>/)?.[1] ?? fallback };
}
