import "server-only";
import { ADAPTERS } from "@/lib/channels/registry";
import type { createAdminClient } from "@/lib/supabase/admin";

// Conversa do contato por onde a Naya realmente consegue mandar: a mais recente entre as de canal com adaptador e conectado
// (Instagram/Messenger ainda não têm adaptador: a conversa mais recente neles não pode "roubar" o lembrete). Sem nenhuma
// entregável, cai na mais recente de qualquer canal — assim o histórico explica o motivo exato (whyNotDelivered).
export async function latestDeliverableConversation(db: ReturnType<typeof createAdminClient>, clientId: string, contactId: string): Promise<{ id: string; kind?: string } | null> {
  const { data: ok } = await db.from("conversations").select("id, channels:channels!conversations_channel_id_fkey!inner(kind, status)")
    .eq("client_id", clientId).eq("contact_id", contactId).in("channels.kind", Object.keys(ADAPTERS)).eq("channels.status", "conectado")
    .order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  if (ok) return { id: ok.id as string, kind: (ok.channels as unknown as { kind: string } | null)?.kind };
  const { data: last } = await db.from("conversations").select("id, channels:channels!conversations_channel_id_fkey(kind)").eq("client_id", clientId).eq("contact_id", contactId)
    .order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  return last ? { id: last.id as string, kind: (last.channels as unknown as { kind: string } | null)?.kind } : null;
}
