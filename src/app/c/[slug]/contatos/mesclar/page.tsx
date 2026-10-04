import Link from "next/link";
import { notFound } from "next/navigation";
import { mergeContactsAction } from "./actions";
import { Card, Empty, Notice, PageHeader, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { PIPELINE } from "@/lib/radar";
import { createClient } from "@/lib/supabase/server";

const phoneBR = (p: string) => (p.length === 13 ? `(${p.slice(2, 4)}) ${p.slice(4, 9)}-${p.slice(9)}` : `(${p.slice(2, 4)}) ${p.slice(4, 8)}-${p.slice(8)}`);
const COLS = "id, name, phone, email, cpf, birthday, source, tags, notes, temperature, pipeline_stage, city, neighborhood, needs_review, merged_into, created_at";
type C = { id: string; name: string | null; phone: string | null; email: string | null; cpf: string | null; birthday: string | null; source: string | null; tags: string[]; notes: string | null; temperature: string | null; pipeline_stage: string | null; city: string | null; neighborhood: string | null; needs_review: boolean; merged_into: string | null; created_at: string };
// Nomes que a tela mostra (no banco ficam os códigos: organico, anuncio, quente, follow_up…).
const SOURCE: Record<string, string> = { anuncio: "Anúncio", organico: "Orgânico", indicacao: "Indicação", site: "Site", importado: "Importado", outro: "Outro" };
const TEMPERATURE: Record<string, string> = { quente: "Quente", morno: "Morno", frio: "Frio" };
const FIELD_ROWS: { key: keyof C; label: string; show?: (v: string) => string }[] = [
  { key: "name", label: "Nome" }, { key: "phone", label: "WhatsApp", show: phoneBR }, { key: "email", label: "E-mail" }, { key: "cpf", label: "CPF" },
  { key: "birthday", label: "Aniversário", show: (v) => v.split("-").reverse().join("/") }, { key: "city", label: "Cidade" }, { key: "neighborhood", label: "Bairro" },
  { key: "source", label: "Origem", show: (v) => SOURCE[v] ?? v }, { key: "temperature", label: "Temperatura", show: (v) => TEMPERATURE[v] ?? v },
  { key: "pipeline_stage", label: "Etapa", show: (v) => PIPELINE[v]?.label ?? v },
];
const MOVE_LABEL: Record<string, string> = {
  agendamentos: "agendamentos", conversas: "conversas", identidades_de_canal: "contas de canal (WhatsApp, Instagram, site…)", memoria_da_ia: "anotações da IA sobre a pessoa",
  tarefas_do_radar: "tarefas do Radar", execucoes_de_maquinas: "execuções de máquinas", convites_nps: "convites de satisfação", respostas_nps: "respostas de satisfação",
  convites_de_pesquisa: "convites de pesquisa", vendas: "vendas", recompensas_de_indicacao: "recompensas de indicação", indicacoes_como_indicado: "indicações (como indicado)",
  indicacoes_como_indicador: "indicações (como quem indicou)", questionarios_enviados_abertos: "questionários enviados e ainda sem resposta",
};
const BLOCK_LABEL: Record<string, string> = {
  execucoes_de_maquinas_repetidas: "as duas pessoas já passaram pela mesma etapa de uma máquina (juntar duplicaria o envio)",
  indicador_no_mesmo_programa: "as duas já são indicadoras no mesmo programa de indicação",
  indicado_duas_vezes: "as duas aparecem como indicadas em indicações diferentes",
};

export default async function Mesclar({ params, searchParams }: PageProps<"/c/[slug]/contatos/mesclar">) {
  const { slug } = await params;
  const sp = await searchParams;
  const a = typeof sp.a === "string" ? sp.a : "", b = typeof sp.b === "string" ? sp.b : "";
  const busca = typeof sp.busca === "string" ? sp.busca.trim().slice(0, 60) : "";
  const aviso = typeof sp.aviso === "string" ? sp.aviso : undefined;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "clientes")) notFound();
  const supabase = await createClient();
  const one = async (id: string) => (id ? ((await supabase.from("contacts").select(COLS).eq("id", id).eq("client_id", client.id).maybeSingle()).data as C | null) : null);
  const [first, second] = await Promise.all([one(a), one(b)]);
  if (!first) notFound();

  // Passo 1: escolher com quem mesclar.
  if (!second) {
    const like = busca.replace(/[%_,()]/g, "");
    const digits = busca.replace(/\D/g, "");
    const filter = like ? `name.ilike.%${like}%,email.ilike.%${like}%${digits.length >= 4 ? `,phone.ilike.%${digits}%` : ""}` : "";
    const { data: found } = filter ? await supabase.from("contacts").select("id, name, phone, email").eq("client_id", client.id).is("merged_into", null).neq("id", first.id).or(filter).order("name").limit(15) : { data: [] };
    return (
      <>
        <Link href={`/c/${slug}/contatos/${first.id}`} className="mb-2 inline-block text-sm text-accent">← Voltar ao contato</Link>
        <PageHeader eyebrow={client.name} title="Mesclar contatos" subtitle={`Escolha o outro cadastro da mesma pessoa que “${first.name ?? "Contato sem nome"}”.`} />
        <Notice message={aviso} />
        <form className="mb-4 flex gap-2">
          <input type="hidden" name="a" value={first.id} />
          <input name="busca" defaultValue={busca} placeholder="Nome, e-mail ou telefone" className={inputClass} />
          <button className={buttonClass}>Buscar</button>
        </form>
        {busca && !(found ?? []).length && <Empty>Nenhum contato encontrado.</Empty>}
        <ul className="flex flex-col gap-2">
          {(found ?? []).map((c) => (
            <li key={c.id} className="flex items-center justify-between rounded-xl border border-line bg-surface p-3 text-sm">
              <span><b>{c.name ?? "Sem nome"}</b> <span className="text-muted">{[c.phone ? phoneBR(c.phone) : null, c.email].filter(Boolean).join(" · ")}</span></span>
              <Link href={`/c/${slug}/contatos/mesclar?a=${first.id}&b=${c.id}`} className={ghostButtonClass}>Comparar</Link>
            </li>
          ))}
        </ul>
      </>
    );
  }

  // Passo 2: lado a lado, com o que será preservado e o que impede.
  if (first.merged_into || second.merged_into) notFound();
  const { data: preview } = await supabase.rpc("merge_contacts_preview", { survivor: first.id, dup: second.id });
  const scan = (preview ?? { mover: {}, impedimentos: {}, historico_protegido: false }) as { mover: Record<string, number>; impedimentos: Record<string, number>; historico_protegido: boolean };
  const blocked = Object.keys(scan.impedimentos).length > 0;
  const moves = Object.entries(scan.mover).filter(([, n]) => n > 0);
  const tags = [...new Set([...(first.tags ?? []), ...(second.tags ?? [])])];
  const swap = `/c/${slug}/contatos/mesclar?a=${second.id}&b=${first.id}`;
  const nm = (c: C) => c.name ?? "Contato sem nome";

  return (
    <>
      <Link href={`/c/${slug}/contatos/${first.id}`} className="mb-2 inline-block text-sm text-accent">← Voltar</Link>
      <PageHeader eyebrow={client.name} title="Mesclar contatos" subtitle="Confira os dois cadastros. Nada é perdido: conversas, agendamentos e demais histórico passam para o contato que fica." />
      <Notice message={aviso} />
      <Card>
        <p className="mb-3 text-sm">O contato que fica é <b>{nm(first)}</b>. <Link href={swap} className="text-accent underline">Trocar (deixar {nm(second)} como principal)</Link></p>
        <form action={mergeContactsAction} className="flex flex-col gap-4">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="survivor" value={first.id} />
          <input type="hidden" name="dup" value={second.id} />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="text-xs text-muted"><th className="py-1 pr-3">Dado</th><th className="pr-3">Fica: {nm(first)}</th><th>Será mesclado: {nm(second)}</th></tr></thead>
              <tbody>
                {FIELD_ROWS.map(({ key, label, show }) => {
                  const v1 = first[key] as string | null, v2 = second[key] as string | null;
                  const conflict = !!v1 && !!v2 && v1 !== v2;
                  const fmt = (v: string | null) => (v ? (show ? show(v) : v) : "—");
                  return (
                    <tr key={key} className="border-t border-line align-top">
                      <td className="py-1.5 pr-3 text-muted">{label}</td>
                      <td className="pr-3">{fmt(v1)}{!v1 && v2 && <span className="ml-1 text-xs text-muted">(vai receber o do outro)</span>}</td>
                      <td>
                        {fmt(v2)}
                        {conflict && (
                          <span className="mt-1 flex flex-col gap-0.5 text-xs">
                            <span className="font-medium text-ink">Dados diferentes — qual manter?</span>
                            <label className="flex items-center gap-1.5"><input type="radio" name={`campo_${key}`} value="survivor" defaultChecked /> o de {nm(first)}</label>
                            <label className="flex items-center gap-1.5"><input type="radio" name={`campo_${key}`} value="duplicate" /> o de {nm(second)}</label>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                <tr className="border-t border-line align-top"><td className="py-1.5 pr-3 text-muted">Etiquetas</td><td colSpan={2}>{tags.length ? tags.join(", ") : "—"} <span className="text-xs text-muted">(juntam as dos dois)</span></td></tr>
                <tr className="border-t border-line align-top"><td className="py-1.5 pr-3 text-muted">Observações</td><td colSpan={2} className="whitespace-pre-wrap">{[first.notes, second.notes].filter(Boolean).join("\n— Do cadastro mesclado:\n") || "—"}</td></tr>
                <tr className="border-t border-line"><td className="py-1.5 pr-3 text-muted">Cadastrado em</td><td>{formatDay(first.created_at)}</td><td>{formatDay(second.created_at)}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="rounded-lg bg-ground p-3 text-sm">
            <p className="mb-1 font-medium">O que passa para {nm(first)}:</p>
            {moves.length ? <ul className="list-disc pl-5">{moves.map(([k, n]) => <li key={k}>{n} {MOVE_LABEL[k] ?? k}</li>)}</ul> : <p className="text-muted">Nada além dos dados acima.</p>}
          </div>
          {scan.historico_protegido && (
            <div className="rounded-lg border border-line p-3 text-sm">
              O cadastro de {nm(second)} tem <b>histórico de questionários</b>, que precisa ser guardado. Por isso ele <b>não será apagado</b>: fica arquivado, escondido das listas, com o aviso “Este contato foi mesclado em {nm(first)}”.
            </div>
          )}
          {blocked && (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
              <b>Não dá para mesclar agora, para não perder informação:</b>
              <ul className="list-disc pl-5">{Object.keys(scan.impedimentos).map((k) => <li key={k}>{BLOCK_LABEL[k] ?? k}</li>)}</ul>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="entendi" disabled={blocked} /> Entendi que a mescla não pode ser desfeita por aqui.</label>
          <div className="flex gap-2">
            <button className={buttonClass} disabled={blocked}>Mesclar contatos</button>
            <Link href={`/c/${slug}/contatos/${first.id}`} className={ghostButtonClass}>Cancelar</Link>
          </div>
        </form>
      </Card>
    </>
  );
}
