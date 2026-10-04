import Link from "next/link";
import { archiveTag, createTag, deleteTag, mergeTags, updateTag } from "./actions";
import { RadarNav } from "@/components/radar-nav";
import { Card, Empty, Field, NoAccess, Notice, PageHeader, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { TAG_MAX } from "@/lib/tag-rules";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Etiquetas" };

type Tag = { id: string; name: string; color: string; description: string | null; origin: string; archived: boolean; contatos: number; maquinas: number; campanhas: number; filtros: number };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const usage = (t: Tag) => [t.maquinas ? plural(t.maquinas, "Máquina", "Máquinas") : null, t.campanhas ? plural(t.campanhas, "campanha", "campanhas") : null, t.filtros ? plural(t.filtros, "filtro salvo", "filtros salvos") : null].filter(Boolean).join(", ");

// Etiquetas dos contatos como cadastro próprio: o que cada uma marca, cor, quantos contatos têm, onde é usada (Máquinas, campanhas, filtros)
// e como organizar (editar, juntar, arquivar, excluir). Quem está em uso é protegido: o banco recusa mexer e explica onde ajustar.
export default async function Etiquetas({ params, searchParams }: PageProps<"/c/[slug]/contatos/etiquetas">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "clientes")) return <NoAccess area="Etiquetas" />;
  const supabase = await createClient();
  const { data } = await supabase.rpc("tags_overview", { target: client.id });
  const all = ((data ?? []) as Tag[]).map((t) => ({ ...t, contatos: Number(t.contatos) }));
  const active = all.filter((t) => !t.archived), archived = all.filter((t) => t.archived);

  const row = (t: Tag) => {
    const used = usage(t);
    return (
      <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <Link href={`/c/${slug}/contatos?etiqueta=${encodeURIComponent(t.name)}`} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 hover:text-accent">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-ground px-2.5 py-0.5 text-sm"><span aria-hidden className="size-2.5 rounded-full" style={{ background: t.color }} />#{t.name}</span>
          <span className="text-muted">{plural(t.contatos, "contato", "contatos")}</span>
          {used && <span className="text-xs text-muted">Em uso em: {used}</span>}
          {t.origin === "automatico" && <Pill tone="muted">Criada automaticamente</Pill>}
          {t.archived && <Pill tone="muted">Arquivada</Pill>}
        </Link>
        {t.description && <span className="basis-full text-xs text-muted">{t.description}</span>}
        <div className="flex flex-wrap items-start gap-2">
          <details>
            <summary className={`${ghostButtonClass} cursor-pointer list-none`}>Editar</summary>
            <form action={updateTag} className="mt-2 flex w-72 flex-col gap-2 rounded-xl border border-line bg-surface p-3">
              <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={t.id} />
              <Field label="Nome"><input name="nome" required maxLength={TAG_MAX} defaultValue={t.name} className={inputClass} /></Field>
              <Field label="Cor"><input name="cor" type="color" defaultValue={t.color} className="h-9 w-16 cursor-pointer rounded border border-line" /></Field>
              <Field label="Descrição (opcional)"><input name="descricao" maxLength={200} defaultValue={t.description ?? ""} className={inputClass} /></Field>
              {used && <span className="text-xs text-muted">Esta etiqueta está em uso ({used}): para mudar o nome, ajuste lá antes. Cor e descrição podem mudar.</span>}
              <button className={`${buttonClass} self-start`}>Salvar</button>
            </form>
          </details>
          {!t.archived && active.length > 1 && (
            <details>
              <summary className={`${ghostButtonClass} cursor-pointer list-none`}>Juntar</summary>
              <form action={mergeTags} className="mt-2 flex w-72 flex-col gap-2 rounded-xl border border-line bg-surface p-3">
                <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={t.id} />
                <span className="text-xs text-muted">Os {plural(t.contatos, "contato", "contatos")} de “{t.name}” passam para a etiqueta escolhida, e “{t.name}” deixa de existir.</span>
                <select name="destino" required className={inputClass} aria-label={`Juntar ${t.name} com`}>
                  {active.filter((o) => o.id !== t.id).map((o) => <option key={o.id} value={o.id}>#{o.name}</option>)}
                </select>
                {used && <span className="text-xs text-bad">Em uso ({used}): ajuste lá antes de juntar.</span>}
                <button className={`${buttonClass} self-start`}>Juntar etiquetas</button>
              </form>
            </details>
          )}
          <form action={archiveTag}>
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={t.id} /><input type="hidden" name="arquivar" value={t.archived ? "0" : "1"} />
            <button className={ghostButtonClass}>{t.archived ? "Reativar" : "Arquivar"}</button>
          </form>
          <details>
            <summary className="cursor-pointer list-none rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-bad hover:bg-ground">Excluir</summary>
            <form action={deleteTag} className="mt-2 flex w-72 flex-col gap-2 rounded-xl border border-bad/40 bg-bad-soft p-3 text-xs">
              <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={t.id} />
              <span>Tira “{t.name}” de {plural(t.contatos, "contato", "contatos")}. Os contatos continuam cadastrados. Não dá para desfazer.</span>
              {used && <span className="font-medium text-bad">Em uso ({used}): o sistema vai recusar até você ajustar lá.</span>}
              <label className="flex items-center gap-2"><input type="checkbox" name="confirmo" /> Entendi, excluir esta etiqueta</label>
              <button className="self-start rounded-lg bg-bad px-3 py-1.5 font-medium text-white">Excluir etiqueta</button>
            </form>
          </details>
        </div>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={`${client.name} · Radar`} title="Etiquetas" subtitle="Marcas que você coloca nos contatos para agrupá-los. Servem de filtro e de público para campanhas e máquinas."
        actions={
          <details className="relative">
            <summary className={`${buttonClass} cursor-pointer list-none`}>+ Criar etiqueta</summary>
            <form action={createTag} className="absolute right-0 z-20 mt-2 flex w-72 flex-col gap-2 rounded-xl border border-line bg-surface p-3 shadow-xl">
              <input type="hidden" name="slug" value={slug} />
              <Field label="Nome"><input name="nome" required maxLength={TAG_MAX} placeholder="ex.: vip" className={inputClass} /></Field>
              <Field label="Cor"><input name="cor" type="color" defaultValue="#64748b" className="h-9 w-16 cursor-pointer rounded border border-line" /></Field>
              <Field label="Descrição (opcional)"><input name="descricao" maxLength={200} className={inputClass} /></Field>
              <button className={`${buttonClass} self-start`}>Criar</button>
            </form>
          </details>
        } />
      <RadarNav slug={slug} perms={perms} active="etiquetas" />
      <Notice message={typeof aviso === "string" ? aviso : undefined} />
      <Card title="Etiquetas" note={plural(active.length, "etiqueta", "etiquetas")}>
        {active.length === 0 ? <Empty>Nenhuma etiqueta ainda. Use “+ Criar etiqueta”, ou marque contatos na lista e escolha “Adicionar etiqueta”.</Empty> : <ul className="divide-y divide-line text-sm">{active.map(row)}</ul>}
      </Card>
      {archived.length > 0 && (
        <Card title="Arquivadas" note="Não aparecem para escolher, mas os contatos continuam com elas.">
          <ul className="divide-y divide-line text-sm">{archived.map(row)}</ul>
        </Card>
      )}
    </div>
  );
}
