import { instagramConfig } from "@/lib/channels/instagram";
import { connectInstagramAccount, instagramSessionContext, readInstagramState } from "@/lib/channels/instagram-connect";

// Volta do login do Instagram. Só conclui se o state é válido e recente, se quem voltou é o mesmo usuário logado que começou,
// e se ele ainda pode configurar a empresa. Nada do que vem na URL (além do código de uso único) é confiado; o token nunca vai ao navegador.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const state = readInstagramState(q.get("state"));
  if (!state) return new Response(null, { status: 400 });
  const back = (aviso: string) =>
    new Response(null, { status: 303, headers: { location: new URL(`/c/${encodeURIComponent(state.slug)}/configuracoes/canais?aviso=${encodeURIComponent(aviso)}`, request.url).toString(), "cache-control": "no-store" } });
  const ctx = await instagramSessionContext(state.slug);
  if (!ctx || ctx.userId !== state.userId) return new Response(null, { status: 403 });
  const code = q.get("code");
  if (q.get("error") || !code) return back("Conexão do Instagram cancelada: nada foi alterado.");
  const cfg = instagramConfig();
  if (!cfg) return back("O Instagram ainda não está configurado no servidor. Fale com a equipe Naya.");
  const r = await connectInstagramAccount(cfg, ctx.client.id, code.replace(/#_$/, ""));
  return back(r.ok ? `Instagram @${r.username} conectado. Peça para alguém mandar uma mensagem para a conta: a Naya responde.` : r.message);
}
