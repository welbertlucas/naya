import Link from "next/link";
import { deleteTemplate } from "../actions";
import { ArtTabs } from "@/components/art-tabs";
import { Card, Notice } from "@/components/ui";
import { cleanContent, EMPTY_CONTENT, encodeArt, isTemplate, OFFICIAL_MODELS, VARIABLE_FIELDS, type VariableKey } from "@/lib/arts";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// Meus modelos: os prontos da Naya e os que a empresa salvou a partir de uma arte.
export default async function ModelsPage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/artes/modelos">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const { data: mine } = await supabase.from("art_templates").select("id, name, template, content, variables").eq("client_id", client.id).order("created_at", { ascending: false }).limit(60);
  const base = `/c/${slug}/campanhas/artes`;
  const thumb = "aspect-square w-full rounded-lg bg-ground object-cover";
  return (
    <div className="flex flex-col gap-5">
      <ArtTabs slug={slug} active="modelos" />
      <Notice message={aviso} />
      <Card title="Modelos da Naya" note="Troque os textos e, se quiser, anexe uma foto de fundo no lugar das cores da marca">
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {OFFICIAL_MODELS.map((m) => (
            <li key={m.id}>
              <Link href={`${base}/modelo/${m.id}`} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-2 hover:border-accent">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${base}/imagem?d=${encodeArt({ content: { ...EMPTY_CONTENT, ...m.content }, template: "fundo" })}&f=quadrado`} alt={m.name} loading="lazy" className={thumb} />
                <span className="text-sm font-medium">{m.name}</span>
                <span className="text-[11px] text-muted">{m.text}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Os seus modelos" note="Salvos a partir de uma arte, em “Salvar como modelo”">
        {(mine ?? []).length ? (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {(mine ?? []).map((t) => (
              <li key={t.id} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-2">
                <Link href={`${base}/modelo/${t.id}`} className="flex flex-col gap-2 hover:text-accent">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${base}/imagem?d=${encodeArt({ content: cleanContent(t.content), template: isTemplate(t.template) ? t.template : "fundo" })}&f=quadrado`} alt={t.name} loading="lazy" className={thumb} />
                  <span className="line-clamp-2 text-sm font-medium">{t.name}</span>
                  <span className="text-[11px] text-muted">Muda: {(t.variables as string[]).map((v) => VARIABLE_FIELDS[v as VariableKey]).filter(Boolean).join(", ")}</span>
                </Link>
                <form action={deleteTemplate}>
                  <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={t.id} />
                  <button className="text-[11px] text-muted hover:text-bad hover:underline">Excluir modelo</button>
                </form>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Nenhum ainda. Abra uma arte e use “Salvar como modelo” para guardar os seus.</p>}
      </Card>
    </div>
  );
}
