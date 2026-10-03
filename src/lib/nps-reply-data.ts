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
      phone: i.phone, optOut: i.optOut, now,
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
  if (!opts.direct) return { ok: false, error: opts.note ?? fallback };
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
