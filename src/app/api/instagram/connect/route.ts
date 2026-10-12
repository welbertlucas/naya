import { instagramAuthorizeUrl, instagramConfig } from "@/lib/channels/instagram";
import { instagramSessionContext, signInstagramState } from "@/lib/channels/instagram-connect";

// Início da conexão: confere sessão e permissão e manda o dono para o login oficial do Instagram. GET sem efeito além do redirecionamento.
export const dynamic = "force-dynamic";

const back = (request: Request, slug: string, aviso: string) =>
  new Response(null, { status: 303, headers: { location: new URL(`/c/${encodeURIComponent(slug)}/configuracoes/canais?aviso=${encodeURIComponent(aviso)}`, request.url).toString(), "cache-control": "no-store" } });

export async function GET(request: Request) {
  const slug = new URL(request.url).searchParams.get("slug") ?? "";
  const ctx = slug ? await instagramSessionContext(slug) : null;
  if (!ctx) return new Response(null, { status: 403 });
  const cfg = instagramConfig();
  if (!cfg) return back(request, slug, "O Instagram ainda não está configurado no servidor. Fale com a equipe Naya.");
  return new Response(null, { status: 303, headers: { location: instagramAuthorizeUrl(cfg, signInstagramState(slug, ctx.userId)), "cache-control": "no-store" } });
}
