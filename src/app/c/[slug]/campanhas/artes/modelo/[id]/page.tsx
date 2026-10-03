import Link from "next/link";
import { notFound } from "next/navigation";
import { ArtModelForm } from "@/components/art-model-form";
import { cleanContent, DEFAULT_TEMPLATE, EMPTY_CONTENT, isTemplate, isVariable, officialModel, PLACEMENTS, type PlacementKey } from "@/lib/arts";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// Usar um modelo (da Naya ou da empresa): só os campos que mudam, foto de fundo opcional e prévia.
export default async function TemplatePage({ params }: PageProps<"/c/[slug]/campanhas/artes/modelo/[id]">) {
  const { slug, id } = await params;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const official = officialModel(id);
  let name = "", content = EMPTY_CONTENT, template = DEFAULT_TEMPLATE, variables: string[] = [], placements: string[] = [];
  if (official) {
    name = official.name; content = cleanContent({ ...EMPTY_CONTENT, ...official.content }); variables = official.variables;
  } else {
    const { data: tpl } = await supabase.from("art_templates").select("name, template, content, variables, placements").eq("client_id", client.id).eq("id", id).maybeSingle();
    if (!tpl) notFound();
    name = tpl.name; content = cleanContent(tpl.content); template = isTemplate(tpl.template) ? tpl.template : DEFAULT_TEMPLATE; variables = tpl.variables as string[]; placements = (tpl.placements ?? []) as string[];
  }
  const { data: uploads } = await supabase.storage.from("artes").list(client.id, { limit: 60, sortBy: { column: "created_at", order: "desc" } });
  const fileUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/artes/${path}`;
  const photos = (uploads ?? []).filter((f) => f.name && !f.name.startsWith(".")).map((f) => ({ path: `${client.id}/${f.name}`, url: fileUrl(`${client.id}/${f.name}`) }));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Link href={`/c/${slug}/campanhas/artes/modelos`} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">← Meus modelos</Link>
        <h2 className="font-display text-xl font-semibold">{name}</h2>
      </div>
      <ArtModelForm
        slug={slug} clientId={client.id} id={id} content={content} template={template} photos={photos}
        variables={variables.filter(isVariable)} placements={placements.filter((p): p is PlacementKey => p in PLACEMENTS)}
      />
    </div>
  );
}
