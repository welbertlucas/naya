import { type NextRequest } from "next/server";
import { renderArt } from "@/lib/art-render";
import { cleanContent, isFormat, isTemplate } from "@/lib/arts";
import { getBrand } from "@/lib/brand-kit-data";
import { createClient } from "@/lib/supabase/server";

// Imagem da arte no painel: prévia (conteúdo no endereço, sem salvar) ou a arte salva; "dl=1" baixa o arquivo.
export async function GET(request: NextRequest, ctx: RouteContext<"/c/[slug]/campanhas/artes/imagem">) {
  const { slug } = await ctx.params;
  const q = request.nextUrl.searchParams;
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return new Response("Empresa não encontrada", { status: 404 });
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "campanhas" });
  if (!allowed) return new Response("Sem acesso às campanhas", { status: 403 });
  const f = q.get("f");
  const format = isFormat(f) ? f : "feed";

  let content, template, title = "arte";
  if (q.get("d")) {
    try {
      const x = JSON.parse(Buffer.from(q.get("d")!, "base64url").toString("utf8"));
      content = cleanContent(x.content);
      template = isTemplate(x.template) ? x.template : "foto";
    } catch {
      return new Response("Prévia inválida", { status: 400 });
    }
  } else {
    const { data: art } = await supabase.from("content_arts").select("title, content, template").eq("client_id", client.id).eq("id", q.get("id") ?? "").maybeSingle();
    if (!art) return new Response("Arte não encontrada", { status: 404 });
    content = cleanContent(art.content);
    template = isTemplate(art.template) ? art.template : "foto";
    title = art.title;
  }
  const safe = title.normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 60) || "arte";
  return renderArt({
    content, template, format, brand: await getBrand(client.id),
    headers: q.get("dl")
      ? { "Content-Disposition": `attachment; filename="${safe}-${format}.png"` }
      // Miniatura/prévia: o endereço já muda quando o conteúdo muda (v=data da edição, ou d=conteúdo), então pode ficar no
      // navegador. É privado (só a pessoa logada). Um ajuste no kit da marca aparece em até 1 hora nas prévias.
      : { "Cache-Control": q.get("d") ? "private, max-age=3600" : q.get("v") ? "private, max-age=86400" : "no-store" },
  });
}
