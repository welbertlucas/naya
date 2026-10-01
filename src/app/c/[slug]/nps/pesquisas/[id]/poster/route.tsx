import { getBrand } from "@/lib/brand-kit-data";
import { renderSurveyPoster } from "@/lib/survey-poster";
import { createClient } from "@/lib/supabase/server";

// Imagem do material de divulgação (PNG, pronto pra imprimir). "dl=1" baixa o arquivo. Mesmo padrão de
// rota sob demanda já usado pelas artes de campanha (campanhas/artes/imagem).
export async function GET(request: Request, ctx: RouteContext<"/c/[slug]/nps/pesquisas/[id]/poster">) {
  const { slug, id } = await ctx.params;
  const dl = new URL(request.url).searchParams.get("dl");
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, name").eq("slug", slug).maybeSingle();
  if (!client) return new Response("Empresa não encontrada", { status: 404 });
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "nps" });
  if (!allowed) return new Response("Sem acesso ao NPS", { status: 403 });
  const { data: survey } = await supabase.from("surveys").select("name, description, token").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!survey) return new Response("Pesquisa não encontrada", { status: 404 });
  const { data: firstQuestion } = await supabase.from("survey_questions").select("text").eq("survey_id", id).eq("client_id", client.id).order("sort").limit(1).maybeSingle();
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const image = await renderSurveyPoster({
    title: "Ajude a gente a melhorar",
    question: survey.description || firstQuestion?.text || survey.name,
    url: `${site}/p/${survey.token}`,
    brand: await getBrand(client.id),
  });
  if (dl) image.headers.set("Content-Disposition", `attachment; filename="pesquisa-${slug}.png"`);
  return image;
}
