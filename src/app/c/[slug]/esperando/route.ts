import { waitingForTeam, type WaitingConv } from "@/lib/alert-sound";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// F56: conversas que passaram para a equipe e ainda não tiveram resposta dela, para o alerta que repete no painel.
// Usa a sessão de quem pergunta (as regras de acesso do banco valem) e a empresa vem do endereço conferido no servidor, nunca do navegador.
export async function GET(_request: Request, ctx: RouteContext<"/c/[slug]/esperando">) {
  const { slug } = await ctx.params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "conversas")) return Response.json({ enabled: false });
  const supabase = await createClient();
  const { data: convs } = await supabase.from("conversations")
    .select("id, handoff_at, contacts:contacts!conversations_contact_id_fkey(name)")
    .eq("client_id", client.id).eq("status", "humano").order("handoff_at", { ascending: true }).limit(50);
  const list: WaitingConv[] = ((convs ?? []) as unknown as { id: string; handoff_at: string | null; contacts: { name: string | null } | null }[])
    .map((c) => ({ id: c.id, handoff_at: c.handoff_at, name: c.contacts?.name ?? null }));
  if (!list.length) return Response.json({ enabled: true, waiting: [] }, { headers: { "Cache-Control": "no-store" } });
  const oldest = list.map((c) => c.handoff_at).filter((x): x is string => !!x).sort()[0];
  let q = supabase.from("messages").select("conversation_id, created_at")
    .eq("client_id", client.id).eq("author", "equipe").in("conversation_id", list.map((c) => c.id));
  if (oldest) q = q.gte("created_at", oldest);
  const { data: replies } = await q.limit(500);
  const waiting = waitingForTeam(list, (replies ?? []) as { conversation_id: string; created_at: string }[]);
  return Response.json({ enabled: true, waiting }, { headers: { "Cache-Control": "no-store" } });
}
