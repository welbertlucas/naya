import { redirect } from "next/navigation";
import { ExportContactsButton } from "@/components/export-contacts-dialog";
import { ContactBulkActions } from "@/components/contact-bulk-actions";
import { RadarNav } from "@/components/radar-nav";
import Link from "next/link";
import { createContact, importContacts } from "../actions";
import { ContactSelectionProvider, RowCheckbox, SelectAllCheckbox, SelectionBar } from "@/components/contact-selection";
import { ChannelBadge, Empty, Field, Notice, PageHeader, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { CONTACT_IMPORT_COLUMNS } from "@/lib/export-columns";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { applyContactFilter, describeContactFilter } from "@/lib/contact-filter";
import { incompleteLead } from "@/lib/lead-rules";
import { createClient } from "@/lib/supabase/server";

const SOURCE: Record<string, string> = { anuncio: "Anúncio", organico: "Orgânico", indicacao: "Indicação", site: "Site", importado: "Importado", outro: "Outro" };
type Row = {
  id: string; name: string | null; phone: string | null; email: string | null; source: string; tags: string[]; needs_review: boolean; last_message_at: string | null; created_at: string;
  contact_identities: { channel_kind: string }[]; ads: { name: string | null } | null;
};
const PAGE_SIZE = 50;
const phoneBR = (p: string) => (p.length === 13 ? `(${p.slice(2, 4)}) ${p.slice(4, 9)}-${p.slice(9)}` : `(${p.slice(2, 4)}) ${p.slice(4, 8)}-${p.slice(8)}`);

export default async function Contatos({ params, searchParams }: PageProps<"/c/[slug]/contatos">) {
  const { slug } = await params;
  const sp = await searchParams;
  const busca = typeof sp.busca === "string" ? sp.busca.trim().slice(0, 60) : "";
  const incompletos = sp.filtro === "incompletos";
  const etiqueta = typeof sp.etiqueta === "string" ? sp.etiqueta.trim().toLowerCase().slice(0, 30) : "";
  const pagina = typeof sp.pagina === "string" && /^\d{1,6}$/.test(sp.pagina) ? Math.max(1, Number(sp.pagina)) : 1;
  const aviso = typeof sp.aviso === "string" ? sp.aviso : undefined;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  const canEdit = hasPerm(perms, "clientes");
  const canExport = hasPerm(perms, "exportar_dados");
  const supabase = await createClient();
  let q = supabase.from("contacts").select("id, name, phone, email, source, tags, needs_review, last_message_at, created_at, contact_identities:contact_identities!contact_identities_contact_id_fkey(channel_kind), ads:ads!contacts_ad_id_fkey(name)", { count: "exact" })
    .eq("client_id", client.id).order("last_message_at", { ascending: false, nullsFirst: false }).order("id") // "id" desempata: sem ele, a mesma pessoa pode cair em duas páginas
    .range((pagina - 1) * PAGE_SIZE, pagina * PAGE_SIZE - 1);
  q = applyContactFilter(q, { ...(busca ? { busca } : {}), ...(incompletos ? { filtro: "incompletos" as const } : {}), ...(etiqueta ? { etiqueta } : {}) });
  const filterObj = { ...(busca ? { busca } : {}), ...(incompletos ? { filtro: "incompletos" } : {}), ...(etiqueta ? { etiqueta } : {}) } as Record<string, string>;
  const [{ data, count }, { data: tagRows }, allTotal] = await Promise.all([
    q,
    canEdit ? supabase.from("tags").select("name, color").eq("client_id", client.id).is("archived_at", null).order("name") : Promise.resolve({ data: [] }),
    Object.keys(filterObj).length
      ? supabase.from("contacts").select("id", { count: "exact", head: true }).eq("client_id", client.id).is("merged_into", null).then((r) => r.count ?? 0)
      : Promise.resolve(null),
  ]);
  const rows = (data ?? []) as unknown as Row[];
  const total = count ?? rows.length;
  const everyone = allTotal ?? total; // sem filtro, o total do resultado é o total de todos
  const filterText = describeContactFilter(filterObj);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hrefFor = (p: number) => {
    const u = new URLSearchParams();
    if (busca) u.set("busca", busca);
    if (incompletos) u.set("filtro", "incompletos");
    if (etiqueta) u.set("etiqueta", etiqueta);
    if (p > 1) u.set("pagina", String(p));
    const qs = u.toString();
    return `/c/${slug}/contatos${qs ? `?${qs}` : ""}`;
  };
  if (pagina > pages) redirect(hrefFor(pages)); // página que não existe mais (apagaram contatos, ou link antigo)

  return (
    <>
      <PageHeader eyebrow={`${client.name} · Radar`} title="Contatos" subtitle={`${total.toLocaleString("pt-BR")} ${total === 1 ? "pessoa" : "pessoas"}${incompletos ? " com cadastro incompleto" : ""}${busca ? ` com “${busca}”` : ""}${etiqueta ? ` com a etiqueta #${etiqueta}` : ""}`} actions={canExport ? <ExportContactsButton slug={slug} filter={filterObj} filterText={filterText} filteredTotal={total} allTotal={everyone} /> : undefined} />
      <div className="mb-4"><RadarNav slug={slug} perms={perms} active="contatos" /></div>
      <Notice message={aviso} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <form className="min-w-[280px] max-w-[440px] flex-1">
          {incompletos && <input type="hidden" name="filtro" value="incompletos" />}
          {etiqueta && <input type="hidden" name="etiqueta" value={etiqueta} />}
          <input name="busca" defaultValue={busca} placeholder="Buscar por nome ou telefone" className={`${inputClass} w-full`} />
        </form>
        <Link href={`/c/${slug}/contatos${incompletos ? "" : "?filtro=incompletos"}`} className="text-sm text-accent hover:underline">
          {incompletos ? "Ver todos" : "Só cadastro incompleto (sem nome ou WhatsApp)"}
        </Link>
        {etiqueta && (
          <span className="flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1 text-sm text-accent-ink">
            Etiqueta #{etiqueta}
            <Link href={`/c/${slug}/contatos${busca || incompletos ? `?${new URLSearchParams({ ...(busca ? { busca } : {}), ...(incompletos ? { filtro: "incompletos" } : {}) })}` : ""}`} aria-label="Tirar o filtro de etiqueta" className="text-muted hover:text-ink">×</Link>
          </span>
        )}
      </div>
      {canEdit && (
        <details className="mb-4 rounded-2xl border border-line bg-surface p-4">
          <summary className="cursor-pointer text-sm font-medium text-accent">Novo contato</summary>
          <form action={createContact} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="slug" value={slug} />
            <Field label="Nome"><input name="name" required maxLength={80} className={inputClass} /></Field>
            <Field label="WhatsApp"><input name="phone" inputMode="tel" placeholder="11 98765-4321" className={inputClass} /></Field>
            <Field label="E-mail"><input name="email" type="email" className={inputClass} /></Field>
            <Field label="CPF"><input name="cpf" placeholder="000.000.000-00" className={inputClass} /></Field>
            <label className="flex items-center gap-2 text-xs text-muted sm:col-span-2 lg:col-span-4"><input type="checkbox" name="outra_pessoa" /> É outra pessoa, criar mesmo assim (use só se o aviso de “possível duplicidade” estiver errado)</label>
            <div className="sm:col-span-2 lg:col-span-4"><button className={buttonClass}>Criar contato</button></div>
          </form>
        </details>
      )}
      {canEdit && (
        <details className="mb-4 rounded-2xl border border-line bg-surface p-4">
          <summary className="cursor-pointer text-sm font-medium text-accent">Importar contatos</summary>
          <div className="mt-3 flex flex-col gap-3 text-sm">
            <ol className="flex list-decimal flex-col gap-1.5 pl-5">
              <li>Baixe o modelo abaixo (arquivo CSV, abre no Excel ou no Google Planilhas).</li>
              <li>Apague a linha de exemplo e preencha uma linha por contato, sem mudar os títulos das colunas.</li>
              <li>Salve mantendo o formato CSV e envie o arquivo aqui.</li>
            </ol>
            <a href={`/c/${slug}/contatos/modelo`} download className={`${ghostButtonClass} w-fit`}>⭳ Baixar modelo (CSV)</a>
            <div className="rounded-lg bg-ground p-3 text-xs text-muted">
              <p className="mb-1.5 font-medium text-ink">Colunas do modelo:</p>
              <ul className="flex flex-col gap-0.5">
                {CONTACT_IMPORT_COLUMNS.map((c) => (
                  <li key={c.label}>
                    <b>{c.label}</b>{c.required ? " (obrigatória)" : ""}{c.hint ? ` — ${c.hint}` : ""}
                  </li>
                ))}
              </ul>
            </div>
            <form action={importContacts} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="slug" value={slug} />
              <input type="file" name="arquivo" accept=".csv,text/csv" required className="text-sm" />
              <button className={buttonClass}>Importar</button>
            </form>
            <p className="text-xs text-muted">
              Até 500 linhas por vez. Quem já existe (mesmo telefone, e-mail ou CPF) não é alterado — a linha é só ignorada, para não sobrescrever um cadastro que a equipe já vem cuidando.
            </p>
          </div>
        </details>
      )}
      {rows.length === 0 ? <Empty>Ninguém encontrado.</Empty> : (
        <ContactSelectionProvider key={`${busca}|${incompletos}|${etiqueta}`} pageIds={rows.map((r) => r.id)} total={total} filter={{ ...(busca ? { busca } : {}), ...(incompletos ? { filtro: "incompletos" } : {}), ...(etiqueta ? { etiqueta } : {}) }}>
        <SelectionBar>
          <ContactBulkActions slug={slug} tags={(tagRows ?? []) as { name: string; color: string }[]} canEdit={canEdit} canExport={canExport} canQuestionnaires={hasPerm(perms, "questionarios")}
            filter={filterObj} filterText={filterText} filteredTotal={total} allTotal={everyone} />
        </SelectionBar>
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-line text-left text-muted">
              <tr>
                <th className="w-10 py-3 pl-4 pr-0 font-normal"><SelectAllCheckbox /></th>
                <th className="px-4 py-3 font-normal">Nome</th><th className="px-4 py-3 font-normal">Telefone</th><th className="px-4 py-3 font-normal">E-mail</th>
                <th className="px-4 py-3 font-normal">Canais</th><th className="px-4 py-3 font-normal">Origem</th><th className="px-4 py-3 font-normal">Última conversa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-accent-soft/40 has-[input:checked]:bg-accent-soft/60">
                  <td className="w-10 py-3 pl-4 pr-0"><RowCheckbox id={r.id} name={r.name ?? "contato sem nome"} /></td>
                  <td className="px-4 py-3">
                    <Link href={`/c/${slug}/contatos/${r.id}`} className="font-medium hover:text-accent">{r.name ?? "Sem nome"}</Link>
                    {r.tags.includes("interessado") && <span className="ml-2"><Pill tone="warn">Interessado</Pill></span>}
                    {incompleteLead(r) && <span className="ml-2"><Pill tone="muted">Cadastro incompleto</Pill></span>}
                    {r.needs_review && <span className="ml-2"><Pill tone="muted">Conferir cadastro</Pill></span>}
                  </td>
                  <td className="px-4 py-3 text-muted">{r.phone ? phoneBR(r.phone) : "—"}</td>
                  <td className="px-4 py-3 text-muted">{r.email ?? "—"}</td>
                  <td className="px-4 py-3"><span className="flex gap-2">{r.contact_identities.map((i) => <ChannelBadge key={i.channel_kind} kind={i.channel_kind} />)}</span></td>
                  <td className="px-4 py-3">{SOURCE[r.source] ?? r.source}{r.ads?.name ? ` · ${r.ads.name}` : ""}</td>
                  <td className="px-4 py-3 text-muted">{r.last_message_at ? formatDay(r.last_message_at) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <nav className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted" aria-label="Paginação">
            <span>{((pagina - 1) * PAGE_SIZE + 1).toLocaleString("pt-BR")}–{((pagina - 1) * PAGE_SIZE + rows.length).toLocaleString("pt-BR")} de {total.toLocaleString("pt-BR")} · página {pagina} de {pages.toLocaleString("pt-BR")}</span>
            <span className="flex gap-2">
              {pagina > 1 && <Link href={hrefFor(pagina - 1)} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-ground">← Anterior</Link>}
              {pagina < pages && <Link href={hrefFor(pagina + 1)} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-ground">Próxima →</Link>}
            </span>
          </nav>
        )}
        </ContactSelectionProvider>
      )}
    </>
  );
}
