import Link from "next/link";
import { notFound } from "next/navigation";
import { createFromTemplate } from "../../actions";
import { cleanContent, encodeArt, isTemplate, isVariable, PLACEMENTS, type PlacementKey, VARIABLE_FIELDS } from "@/lib/arts";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

const input = "w-full rounded-lg border border-line bg-ground px-3 py-2 text-sm";

// Usar um modelo: só os campos que mudam; o resto vem do modelo.
export default async function TemplatePage({ params }: PageProps<"/c/[slug]/campanhas/artes/modelo/[id]">) {
  const { slug, id } = await params;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const { data: tpl } = await supabase.from("art_templates").select("id, name, template, content, variables, placements").eq("client_id", client.id).eq("id", id).maybeSingle();
  if (!tpl) notFound();
  const content = cleanContent(tpl.content);
  const vars = (tpl.variables as string[]).filter(isVariable);
  const base = `/c/${slug}/campanhas/artes`;
  const chosen = (tpl.placements as string[]).filter((p): p is PlacementKey => p in PLACEMENTS);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Link href={base} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">← Artes</Link>
        <h2 className="font-display text-xl font-bold">{tpl.name}</h2>
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[1fr_360px]">
        <form action={createFromTemplate} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} />
          <h3 className="text-sm font-semibold">O que muda desta vez</h3>
          {vars.map((k) => (
            <label key={k} className="flex flex-col gap-1 text-xs text-muted">{VARIABLE_FIELDS[k]}
              <input name={k} defaultValue={content[k]} maxLength={k === "body" ? 300 : 160} className={input} />
            </label>
          ))}
          <h3 className="mt-1 text-sm font-semibold">Onde vai ser usada</h3>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(PLACEMENTS) as PlacementKey[]).map((k) => (
              <label key={k} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                <input type="checkbox" name="placements" value={k} defaultChecked={chosen.length ? chosen.includes(k) : k === "instagram_feed"} className="accent-accent" />
                {PLACEMENTS[k].label}
              </label>
            ))}
          </div>
          <button className="self-start rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">Criar arte</button>
          <p className="text-xs text-muted">A arte abre no editor para você conferir, ajustar e baixar.</p>
        </form>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${base}/imagem?d=${encodeArt({ content, template: isTemplate(tpl.template) ? tpl.template : "foto" })}&f=quadrado`} alt="Prévia do modelo" className="w-full rounded-xl border border-line bg-ground shadow-sm" />
      </div>
    </div>
  );
}
