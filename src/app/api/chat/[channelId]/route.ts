import { after } from "next/server";
import { parseSite, site, VISITOR } from "@/lib/channels/site";
import { handleInbound } from "@/lib/core";
import { createAdminClient } from "@/lib/supabase/admin";

// Chat do site: a janela (na página /chat/<canal>, do próprio domínio da Naya) envia a mensagem do visitante
// e busca as respostas. Outros sites não conseguem chamar (o navegador bloqueia pedidos de outra origem).
export const maxDuration = 60;

async function channelOf(channelId: string) {
  if (!/^[0-9a-f-]{36}$/.test(channelId)) return null;
  const { data } = await createAdminClient().from("channels").select("id, client_id, kind, status, active, external_id").eq("id", channelId).eq("kind", "site").maybeSingle();
  return data && data.active && data.status === "conectado" ? data : null;
}

export async function POST(request: Request, ctx: RouteContext<"/api/chat/[channelId]">) {
  const channel = await channelOf((await ctx.params).channelId);
  if (!channel) return Response.json({ ok: false, error: "Chat desativado." }, { status: 404 });
  const msg = parseSite(await request.json().catch(() => null));
  if (!msg) return Response.json({ ok: false, error: "Mensagem inválida." }, { status: 400 });
  after(async () => {
    try {
      await handleInbound(channel, site, { token: "", account: null }, msg);
    } catch (e) {
      console.error("site: falha ao processar", channel.id, e instanceof Error ? e.message : e);
    }
  });
  return Response.json({ ok: true });
}

// Mensagens da conversa do visitante (as dele, as da Naya e as da equipe), depois de "after".
export async function GET(request: Request, ctx: RouteContext<"/api/chat/[channelId]">) {
  const channel = await channelOf((await ctx.params).channelId);
  if (!channel) return Response.json({ ok: false, messages: [] }, { status: 404 });
  const url = new URL(request.url);
  const visitor = url.searchParams.get("v") ?? "";
  if (!VISITOR.test(visitor)) return Response.json({ ok: true, messages: [] });
  const db = createAdminClient();
  const { data: ident } = await db.from("contact_identities").select("contact_id").eq("client_id", channel.client_id).eq("channel_kind", "site").eq("external_id", visitor).maybeSingle();
  if (!ident) return Response.json({ ok: true, messages: [] });
  const since = url.searchParams.get("after");
  let q = db.from("messages").select("id, direction, author, kind, body, payload, created_at, conversations:conversations!messages_conversation_id_fkey!inner(contact_id, channel_id)")
    .eq("client_id", channel.client_id).eq("conversations.contact_id", ident.contact_id).eq("conversations.channel_id", channel.id)
    .order("created_at", { ascending: true }).limit(60);
  if (since && Number.isFinite(Date.parse(since))) q = q.gt("created_at", since);
  const { data } = await q;
  const messages = (data ?? []).map((m) => ({
    id: m.id, mine: m.direction === "in", author: m.author, body: m.body.replace(/^\*([^*\n]{1,80}):\*\n/, "$1:\n"),
    menu: m.direction === "out" ? ((m.payload as { menu?: string[] } | null)?.menu?.length ?? 0) : 0, at: m.created_at,
  }));
  return Response.json({ ok: true, messages }, { headers: { "Cache-Control": "no-store" } });
}
