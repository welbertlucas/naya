import { createClient } from "@/lib/supabase/server";

// "Gerar pôster (PDF)": página A4 só com o pôster (a mesma imagem de ../poster) que abre a impressão do
// navegador — "Salvar como PDF" gera o arquivo. Sem biblioteca de PDF nova: o navegador faz a conversão.
export async function GET(_request: Request, ctx: RouteContext<"/c/[slug]/nps/pesquisas/[id]/poster/pdf">) {
  const { slug, id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Pesquisa não encontrada", { status: 404 });
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return new Response("Empresa não encontrada", { status: 404 });
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "nps" });
  if (!allowed) return new Response("Sem acesso ao NPS", { status: 403 });
  const { data: survey } = await supabase.from("surveys").select("name").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!survey) return new Response("Pesquisa não encontrada", { status: 404 });
  const title = survey.name.replace(/[<>&"]/g, "");
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Pôster — ${title}</title>
<style>@page{size:A4;margin:0}html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center;background:#fff}
img{max-width:100%;max-height:100vh;object-fit:contain}</style></head>
<body><img src="/c/${encodeURIComponent(slug)}/nps/pesquisas/${id}/poster" alt="Pôster da pesquisa" onload="setTimeout(()=>window.print(),150)"></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
