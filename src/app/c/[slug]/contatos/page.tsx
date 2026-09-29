import { ExportButton } from "@/components/export-button";
import Link from "next/link";
import { ChannelBadge, Empty, PageHeader, Pill, inputClass } from "@/components/ui";
import { getClientBySlug } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { INCOMPLETE_FILTER, incompleteLead } from "@/lib/lead-rules";
import { createClient } from "@/lib/supabase/server";

const SOURCE: Record<string, string> = { anuncio: "Anúncio", organico: "Orgânico", indicacao: "Indicação", site: "Site", importado: "Importado", outro: "Outro" };
type Row = { id: string; name: string | null; phone: string | null; source: string; tags: string[]; last_message_at: string | null; created_at: string; contact_identities: { channel_kind: string }[]; ads: { name: string | null } | null };

export default async function Contatos({ params, searchParams }: PageProps<"/c/[slug]/contatos">) {
  const { slug } = await params;
  const sp = await searchParams;
  const busca = typeof sp.busca === "string" ? sp.busca.trim().slice(0, 60) : "";
  const incompletos = sp.filtro === "incompletos";
  const client = await getClientBySlug(slug);
  let q = (await createClient()).from("contacts").select("id, name, phone, source, tags, last_message_at, created_at, contact_identities:contact_identities!contact_identities_contact_id_fkey(channel_kind), ads:ads!contacts_ad_id_fkey(name)")
    .eq("client_id", client.id).order("last_message_at", { ascending: false, nullsFirst: false }).limit(200);
  if (busca) q = q.or(`name.ilike.%${busca.replace(/[%,()]/g, "")}%,phone.ilike.%${busca.replace(/\D/g, "") || "~"}%`);
  if (incompletos) q = q.or(INCOMPLETE_FILTER);
  const { data } = await q;
  const rows = (data ?? []) as unknown as Row[];

  return (
    <>
      <PageHeader eyebrow={client.name} title="Contatos" subtitle={`${rows.length} ${rows.length === 1 ? "pessoa" : "pessoas"}${incompletos ? " com cadastro incompleto" : ""}${busca ? ` com “${busca}”` : ""}`} actions={<ExportButton href={`/c/${slug}/exportar?tipo=contatos`} />} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <form className="w-full max-w-md">
          {incompletos && <input type="hidden" name="filtro" value="incompletos" />}
          <input name="busca" defaultValue={busca} placeholder="Buscar por nome ou telefone" className={inputClass} />
        </form>
        <Link href={`/c/${slug}/contatos${incompletos ? "" : "?filtro=incompletos"}`} className="text-sm text-accent hover:underline">
          {incompletos ? "Ver todos" : "Só cadastro incompleto (sem nome ou WhatsApp)"}
        </Link>
      </div>
      {rows.length === 0 ? <Empty>Ninguém encontrado.</Empty> : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line text-left text-muted">
              <tr><th className="px-4 py-3 font-normal">Nome</th><th className="px-4 py-3 font-normal">Canais</th><th className="px-4 py-3 font-normal">Origem</th><th className="px-4 py-3 font-normal">Última conversa</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-accent-soft/40">
                  <td className="px-4 py-3">
                    <Link href={`/c/${slug}/contatos/${r.id}`} className="font-medium hover:text-accent">{r.name ?? "Sem nome"}</Link>
                    {r.tags.includes("interessado") && <span className="ml-2"><Pill tone="warn">Interessado</Pill></span>}
                    {incompleteLead(r) && <span className="ml-2"><Pill tone="muted">Cadastro incompleto</Pill></span>}
                  </td>
                  <td className="px-4 py-3"><span className="flex gap-2">{r.contact_identities.map((i) => <ChannelBadge key={i.channel_kind} kind={i.channel_kind} />)}</span></td>
                  <td className="px-4 py-3">{SOURCE[r.source] ?? r.source}{r.ads?.name ? ` · ${r.ads.name}` : ""}</td>
                  <td className="px-4 py-3 text-muted">{r.last_message_at ? formatDay(r.last_message_at) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
