import { type ConvForSound, shouldChime, type SoundPref } from "@/lib/alert-sound";
import { getClientBySlug, getUser, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// Mensagens novas de clientes desde "desde", para o som de alerta. Usa a sessão de quem pergunta:
// só conta o que a pessoa pode ver e o que combina com a preferência dela (Minha conta → Som de alerta).
export async function GET(request: Request, ctx: RouteContext<"/c/[slug]/novas-mensagens">) {
  const { slug } = await ctx.params;
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  const pref = (user.user_metadata?.alert_sound as string | undefined) ?? "equipe";
  if (pref === "desligado" || !hasPerm(await myPerms(client.id), "conversas")) return Response.json({ enabled: false });

  const raw = new URL(request.url).searchParams.get("desde") ?? "";
  const since = Number.isFinite(Date.parse(raw)) ? new Date(Math.max(Date.parse(raw), Date.now() - 10 * 60000)).toISOString() : new Date(Date.now() - 60000).toISOString();
  const supabase = await createClient();
  const [{ data: rows }, { data: me }] = await Promise.all([
    supabase.from("messages")
      .select("created_at, conversations:conversations!messages_conversation_id_fkey!inner(status, assignee, department_id)")
      .eq("client_id", client.id).eq("direction", "in").eq("author", "contato").gt("created_at", since).order("created_at", { ascending: false }).limit(50),
    supabase.from("members").select("department_id").eq("client_id", client.id).eq("user_id", user.id).maybeSingle(),
  ]);
  const mine = ((rows ?? []) as unknown as { created_at: string; conversations: ConvForSound }[])
    .filter((m) => shouldChime(pref as SoundPref, m.conversations, user.id, me?.department_id ?? null));
  return Response.json({ enabled: true, count: mine.length, latest: mine[0]?.created_at ?? null }, { headers: { "Cache-Control": "no-store" } });
}
