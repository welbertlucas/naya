import { parseLead } from "@/lib/channels/site";
import { prechatOn, registerLead, siteChannel } from "@/lib/site-lead";

// Formulário antes do chat do site: nome, WhatsApp e e-mail do visitante (com a permissão de contato).
export async function POST(request: Request, ctx: RouteContext<"/api/chat/[channelId]/lead">) {
  const channel = await siteChannel((await ctx.params).channelId);
  if (!channel || !prechatOn(channel)) return Response.json({ ok: false, error: "Chat desativado." }, { status: 404 });
  const parsed = parseLead(await request.json().catch(() => null));
  if (!parsed.ok) return Response.json(parsed, { status: 400 });
  await registerLead(channel, parsed.lead);
  return Response.json({ ok: true });
}
