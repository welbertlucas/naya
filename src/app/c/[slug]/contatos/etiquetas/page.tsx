import Link from "next/link";
import { deleteTag, renameTag } from "./actions";
import { RadarNav } from "@/components/radar-nav";
import { Card, Empty, NoAccess, Notice, PageHeader, Pill, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { TAG_MAX } from "@/lib/tag-rules";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Etiquetas" };

// Etiquetas dos contatos: o que cada uma marca, quantos contatos têm, e como organizar (renomear, juntar, apagar). São as mesmas
// etiquetas usadas nos filtros de Contatos, no Radar, nas Campanhas e nas Máquinas.
export default async function Etiquetas({ params, searchParams }: PageProps<"/c/[slug]/contatos/etiquetas">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "clientes")) return <NoAccess area="Etiquetas" />;
  const canEdit = hasPerm(perms, "clientes");
  const supabase = await createClient();
  const { data } = await supabase.rpc("contact_tag_counts", { target: client.id });
  const tags = (data ?? []) as { tag: string; n: number }[];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={`${client.name} · Radar`} title="Etiquetas" subtitle="Marcas que você coloca nos contatos para agrupá-los. Servem de filtro e de público para campanhas e máquinas." />
      <RadarNav slug={slug} perms={perms} active="etiquetas" />
      <Notice message={typeof aviso === "string" ? aviso : undefined} />
      <Card title="Etiquetas em uso" note={`${tags.length} ${tags.length === 1 ? "etiqueta" : "etiquetas"}`}>
        {tags.length === 0 ? <Empty>Nenhuma etiqueta ainda. Para criar uma, abra um contato (ou uma conversa) e escreva a etiqueta no campo de etiquetas.</Empty> : (
          <ul className="divide-y divide-line text-sm">
            {tags.map((t) => (
              <li key={t.tag} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <Link href={`/c/${slug}/contatos?etiqueta=${encodeURIComponent(t.tag)}`} className="flex min-w-0 flex-1 items-center gap-3 hover:text-accent">
                  <Pill tone="muted">#{t.tag}</Pill>
                  <span className="text-muted">{t.n} {Number(t.n) === 1 ? "contato" : "contatos"}</span>
                </Link>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <details className="group">
                      <summary className={`${ghostButtonClass} cursor-pointer list-none`}>Renomear</summary>
                      <form action={renameTag} className="mt-2 flex flex-col gap-2 rounded-xl border border-line bg-surface p-3">
                        <input type="hidden" name="slug" value={slug} /><input type="hidden" name="tag" value={t.tag} />
                        <input name="novo" required maxLength={TAG_MAX} defaultValue={t.tag} className={inputClass} aria-label={`Novo nome da etiqueta ${t.tag}`} />
                        <span className="text-xs text-muted">Se já existir uma etiqueta com esse nome, as duas viram uma só.</span>
                        <button className="self-start rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-ink">Salvar</button>
                      </form>
                    </details>
                    <details>
                      <summary className="cursor-pointer list-none rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-bad hover:bg-ground">Apagar</summary>
                      <form action={deleteTag} className="mt-2 flex flex-col gap-2 rounded-xl border border-bad/40 bg-bad-soft p-3 text-xs">
                        <input type="hidden" name="slug" value={slug} /><input type="hidden" name="tag" value={t.tag} />
                        <span>Tira “{t.tag}” de {t.n} {Number(t.n) === 1 ? "contato" : "contatos"}. Os contatos continuam cadastrados.</span>
                        <button className="self-start rounded-lg bg-bad px-3 py-1.5 font-medium text-white">Confirmar e apagar</button>
                      </form>
                    </details>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
