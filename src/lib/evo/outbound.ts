import "server-only";
import { latestDeliverableConversation } from "@/lib/conversation-pick";
import type { createAdminClient } from "@/lib/supabase/admin";

// Por onde a máquina "Ativos sem passagem" fala com o aluno: a conversa de WhatsApp (oficial ou por QR) que ELE JÁ TEM. A Naya não abre conversa nova nem registra número de ninguém:
// se o aluno nunca escreveu para a academia (sem primeiro contato), não há conversa e a máquina não manda nada. Quem decide se o aluno pode receber é o primeiro contato
// (contacts.first_contact_at, gravado quando ele escreve pela primeira vez), conferido no motor.
type Db = ReturnType<typeof createAdminClient>;

export async function findWhatsAppConversation(db: Db, clientId: string, contactId: string): Promise<{ id: string } | null> {
  const conv = await latestDeliverableConversation(db, clientId, contactId);
  return conv && (conv.kind === "whatsapp" || conv.kind === "whatsapp_gateway") ? { id: conv.id } : null;
}
