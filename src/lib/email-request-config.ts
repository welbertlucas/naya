import { EMAIL_REQUEST_MAX_CHARS, emailRequestTextError } from "@/lib/lead-rules";
import type { createClient } from "@/lib/supabase/server";

// Mensagem do pedido de e-mail, por empresa (Configurações → Conversas → Respostas automáticas). Fica em client_settings.lead_email_message; nula = texto padrão do código.
// A empresa vem da sessão (quem chama), nunca do formulário.
export type SaveEmailRequestResult = { ok: boolean; message: string };

export async function saveEmailRequestMessage(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, input: { text: string; restore: boolean }): Promise<SaveEmailRequestResult> {
  const text = input.text.trim().slice(0, EMAIL_REQUEST_MAX_CHARS + 200);
  const problem = input.restore ? null : emailRequestTextError(text);
  if (problem) return { ok: false, message: problem };
  // .select: a regra de acesso do banco pode fazer o update atingir 0 linhas SEM erro; sem isso a tela diria "salva" sem ter salvo.
  const { data: saved, error } = await supabase.from("client_settings").update({ lead_email_message: input.restore ? null : text }).eq("client_id", clientId).select("client_id");
  if (error) return { ok: false, message: "Não foi possível salvar a mensagem (o banco ainda precisa ser atualizado)." };
  if (!saved?.length) return { ok: false, message: "Não foi possível salvar: o seu perfil não tem permissão para alterar estas configurações." };
  return { ok: true, message: input.restore ? "Texto padrão restaurado." : "Mensagem salva." };
}
