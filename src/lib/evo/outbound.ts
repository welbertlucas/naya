import "server-only";
import { latestDeliverableConversation } from "@/lib/conversation-pick";
import { AUSENCIA_REASON } from "@/lib/evo/ausencia";
import { normalizeBrPhone } from "@/lib/phone";
import type { createAdminClient } from "@/lib/supabase/admin";

// A conversa por onde a Naya fala PRIMEIRO com um aluno (máquina "Ativos sem passagem"). Os alunos do EVO viram contatos (H3), mas ainda não escreveram: não têm conversa.
// Se já houver uma conversa de WhatsApp com ele (oficial ou por QR), usa a mais recente. Senão abre uma no WhatsApp por QR conectado da empresa (decisão C1), com a identidade do celular dele
// no canal, e deixa a conversa com a IA (se ele responder, a Naya segue). Só acontece aqui, com o contato já escolhido pelo conector; nunca recebe número do navegador.
// Não registra consentimento nem manda aviso de privacidade: a mensagem é do relacionamento da academia com o próprio aluno, e quem pedir para sair sai (opt-out reconferido no envio).
type Db = ReturnType<typeof createAdminClient>;
export type OpenResult = { ok: true; id: string; created: boolean } | { ok: false; reason: string };

export async function openWhatsAppConversation(db: Db, clientId: string, contactId: string): Promise<OpenResult> {
  const existing = await latestDeliverableConversation(db, clientId, contactId);
  if (existing && (existing.kind === "whatsapp" || existing.kind === "whatsapp_gateway")) return { ok: true, id: existing.id, created: false };

  const { data: channel } = await db.from("channels").select("id").eq("client_id", clientId).eq("kind", "whatsapp_gateway").eq("status", "conectado").order("created_at").limit(1).maybeSingle();
  if (!channel) return { ok: false, reason: AUSENCIA_REASON.semCanal };
  const { data: contact } = await db.from("contacts").select("phone").eq("id", contactId).eq("client_id", clientId).is("merged_into", null).maybeSingle();
  const phone = normalizeBrPhone(contact?.phone as string | null | undefined);
  if (!phone) return { ok: false, reason: AUSENCIA_REASON.semCelular };

  const { data: ident } = await db.from("contact_identities").select("contact_id").eq("client_id", clientId).eq("channel_kind", "whatsapp_gateway").eq("external_id", phone).maybeSingle();
  if (ident && ident.contact_id !== contactId) return { ok: false, reason: AUSENCIA_REASON.numeroDeOutro };
  if (!ident) {
    const { error } = await db.from("contact_identities").insert({ client_id: clientId, contact_id: contactId, channel_kind: "whatsapp_gateway", external_id: phone });
    if (error) return { ok: false, reason: "Não foi possível registrar o celular do aluno no WhatsApp." };
  }
  const { data: conv, error } = await db.from("conversations").insert({ client_id: clientId, contact_id: contactId, channel_id: channel.id, status: "ia" }).select("id").single();
  if (error || !conv) return { ok: false, reason: "Não foi possível abrir a conversa com o aluno." };
  return { ok: true, id: conv.id as string, created: true };
}
