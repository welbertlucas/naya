import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { replyOptions, type ReplyOptions } from "@/lib/nps";

// Opções de resposta para várias avaliações de uma vez (2 consultas no total, não 2 por linha). Lê com a chave do
// servidor porque a pessoa com a permissão "nps" nem sempre tem "conversas"; tudo preso à empresa. Só devolve o que a
// tela precisa decidir: canal da conversa, se está conectado e se o cliente falou nas últimas 24h.
export async function loadReplyOptions(
  clientId: string, items: { key: string; conversationId: string | null; phone: string | null; optOut: boolean }[],
): Promise<Map<string, ReplyOptions>> {
  const db = createAdminClient();
  const ids = [...new Set(items.map((i) => i.conversationId).filter((v): v is string => !!v))];
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: waReady } = await db.from("channels").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("kind", "whatsapp").eq("status", "conectado");
  const [{ data: convs }, { data: recent }] = ids.length ? await Promise.all([
    db.from("conversations").select("id, channels:channels!conversations_channel_id_fkey(kind, status)").eq("client_id", clientId).in("id", ids),
    db.from("messages").select("conversation_id, created_at").eq("client_id", clientId).eq("direction", "in").gte("created_at", since).in("conversation_id", ids),
  ]) : [{ data: [] }, { data: [] }];
  const channelOf = new Map((convs ?? []).map((c) => [c.id as string, c.channels as unknown as { kind: string; status: string } | null]));
  const lastIn = new Map<string, string>();
  for (const m of recent ?? []) {
    const id = m.conversation_id as string;
    if (!lastIn.has(id) || (m.created_at as string) > lastIn.get(id)!) lastIn.set(id, m.created_at as string);
  }
  const now = new Date();
  return new Map(items.map((i) => {
    const ch = i.conversationId ? channelOf.get(i.conversationId) ?? null : null;
    return [i.key, replyOptions({
      convKind: ch?.kind ?? null, convConnected: ch?.status === "conectado", lastInboundAt: i.conversationId ? lastIn.get(i.conversationId) ?? null : null,
      phone: i.phone, optOut: i.optOut, whatsappChannelReady: (waReady ?? 0) > 0, now,
    })];
  }));
}

// Envio direto da resposta pelo canal da conversa existente (nunca cria conversa). Segue o caminho de replyAsStaff:
// grava a mensagem antes de entregar (aparece em /conversas mesmo se falhar) e marca a conversa como com a equipe.
// Só devolve ok quando o canal ACEITOU: se recusou, quem chama não pode registrar a avaliação como respondida.
export async function sendReplyViaConversation(
  supabase: Awaited<ReturnType<typeof import("@/lib/supabase/server").createClient>>,
  f: { clientId: string; conversationId: string | null; contactId: string | null; message: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { deliverToChannel } = await import("@/lib/core");
  const { getUser } = await import("@/lib/data");
  const fallback = "Não consegui enviar pelo canal da conversa (desconectado ou sem histórico). Use o WhatsApp ou o e-mail.";
  if (!f.conversationId) return { ok: false, error: fallback };
  const db = createAdminClient();
  const { data: contact } = f.contactId ? await db.from("contacts").select("phone, opted_out_at").eq("id", f.contactId).eq("client_id", f.clientId).maybeSingle() : { data: null };
  const opts = (await loadReplyOptions(f.clientId, [{ key: "k", conversationId: f.conversationId, phone: contact?.phone ?? null, optOut: !!contact?.opted_out_at }])).get("k")!;
  if (!opts.direct) return { ok: false, error: fallback };
  const user = await getUser();
  const { data: conv } = await supabase.from("conversations").select("channel_id").eq("id", f.conversationId).eq("client_id", f.clientId).maybeSingle();
  const now = new Date().toISOString();
  const { data: saved } = await supabase.from("messages").insert({
    client_id: f.clientId, conversation_id: f.conversationId, channel_id: conv?.channel_id, direction: "out", author: "equipe", author_user: user.id, body: f.message, created_at: now,
  }).select("id").single();
  const sent = await deliverToChannel(f.clientId, f.conversationId, { text: f.message });
  if (saved) await supabase.from("messages").update(sent?.ok ? { external_id: sent.externalId } : { delivery_status: "falhou" }).eq("id", saved.id);
  if (!sent || !sent.ok) return { ok: false, error: sent && !sent.ok ? `O canal recusou o envio: ${sent.error}` : fallback };
  await supabase.from("conversations").update({ last_message_at: now, status: "humano", assignee: user.id }).eq("id", f.conversationId);
  return { ok: true };
}

// WhatsApp dentro da Naya: acha a conversa de WhatsApp do contato (a mais recente) ou cria uma a partir do telefone do
// cadastro, no número de WhatsApp conectado da empresa. Quem chama já conferiu as permissões "nps" e "conversas".
export async function openWhatsappConversation(
  clientId: string, contactId: string | null, userId: string,
): Promise<{ ok: true; conversationId: string } | { ok: false; error: string }> {
  if (!contactId) return { ok: false, error: "Esta avaliação não tem cliente ligado." };
  const db = createAdminClient();
  const { data: contact } = await db.from("contacts").select("phone, opted_out_at").eq("id", contactId).eq("client_id", clientId).maybeSingle();
  if (!contact) return { ok: false, error: "Cliente não encontrado." };
  if (contact.opted_out_at) return { ok: false, error: "O cliente pediu para não receber mensagens." };
  const { data: existing } = await db.from("conversations")
    .select("id, channels:channels!conversations_channel_id_fkey!inner(kind, status)")
    .eq("client_id", clientId).eq("contact_id", contactId).eq("channels.kind", "whatsapp")
    .order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  if (existing) return { ok: true, conversationId: existing.id as string };
  const { normalizeBrPhone } = await import("@/lib/phone");
  const number = normalizeBrPhone(contact.phone);
  if (!number) return { ok: false, error: "O cadastro do cliente não tem um telefone de WhatsApp válido." };
  const { data: channel } = await db.from("channels").select("id").eq("client_id", clientId).eq("kind", "whatsapp").eq("status", "conectado").order("created_at").limit(1).maybeSingle();
  if (!channel) return { ok: false, error: "O WhatsApp da empresa não está conectado. Conecte em Configurações → Canais." };
  const { data: ident } = await db.from("contact_identities").select("contact_id").eq("client_id", clientId).eq("channel_kind", "whatsapp").eq("external_id", number).maybeSingle();
  if (ident && ident.contact_id !== contactId) return { ok: false, error: "Este número já está ligado a outro cliente." };
  if (!ident) {
    const { error } = await db.from("contact_identities").insert({ client_id: clientId, contact_id: contactId, channel_kind: "whatsapp", external_id: number });
    if (error) return { ok: false, error: "Não foi possível preparar o WhatsApp deste cliente." };
  }
  const { data: conv } = await db.from("conversations").insert({ client_id: clientId, contact_id: contactId, channel_id: channel.id, status: "humano", assignee: userId }).select("id").single();
  return conv ? { ok: true, conversationId: conv.id as string } : { ok: false, error: "Não foi possível abrir a conversa." };
}
