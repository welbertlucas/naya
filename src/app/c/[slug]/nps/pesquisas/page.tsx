import Link from "next/link";
import { createSurvey, duplicateSurvey, setSurveyStatus } from "./actions";
import { Empty, GlobeIcon, NoAccess, Notice, PageHeader, PersonIcon, Pill, PlusIcon, ghostButtonClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatInt } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";

const STATUS: Record<string, { label: string; tone: "brand" | "ok" | "muted" | "warn" }> = {
  rascunho: { label: "Rascunho", tone: "brand" }, ativa: { label: "Ativa", tone: "ok" }, encerrada: { label: "Encerrada", tone: "warn" }, arquivada: { label: "Arquivada", tone: "muted" },
};
const TABS = [{ key: "ativa", label: "Ativas" }, { key: "rascunho", label: "Rascunhos" }, { key: "encerrada", label: "Encerradas" }, { key: "arquivada", label: "Arquivadas" }];
const when = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });

// Pesquisas: extensão do NPS (menu NPS → aba Pesquisas). Lista, criação (com templates opcionais) e ações rápidas.
export default async function SurveysPage({ params, searchParams }: PageProps<"/c/[slug]/nps/pesquisas">) {
  const { slug } = await params;
  const { aviso, status: statusParam } = await searchParams;
  const status = ["rascunho", "ativa", "encerrada", "arquivada"].includes(String(statusParam)) ? String(statusParam) : "ativa";
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Pesquisas (NPS)" moduleOff={await permBlockedByModule(client.id, "nps", "tela")} />;
  const supabase = await createClient();
  const { data: list } = await supabase.from("surveys").select("id, name, mode, status, created_at, expires_at, max_responses")
    .eq("client_id", client.id).eq("status", status).order("created_at", { ascending: false }).limit(100);
  const { count: draftCount } = status !== "rascunho"
    ? await supabase.from("surveys").select("*", { count: "exact", head: true }).eq("client_id", client.id).eq("status", "rascunho")
    : { count: 0 };
  const statusCounts = Object.fromEntries(await Promise.all(TABS.map(async (t) => {
    const { count } = await supabase.from("surveys").select("*", { count: "exact", head: true }).eq("client_id", client.id).eq("status", t.key);
    return [t.key, count ?? 0] as const;
  })));
  const { data: npsAuto } = await supabase.from("automations").select("id, active, survey_id").eq("client_id", client.id).eq("kind", "nps").eq("managed", true).maybeSingle();
  const { data: npsAutoSurvey } = npsAuto?.survey_id ? await supabase.from("surveys").select("name").eq("id", npsAuto.survey_id).maybeSingle() : { data: null };
  const ids = (list ?? []).map((s) => s.id);
  const [{ data: responseRows }, { data: questionRows }] = await Promise.all([
    ids.length ? supabase.from("survey_responses").select("survey_id").in("survey_id", ids) : Promise.resolve({ data: [] as { survey_id: string }[] }),
    ids.length ? supabase.from("survey_questions").select("survey_id, type").in("survey_id", ids).order("survey_id").order("sort") : Promise.resolve({ data: [] as { survey_id: string; type: string }[] }),
  ]);
  const responseCount = new Map<string, number>();
  for (const r of responseRows ?? []) responseCount.set(r.survey_id, (responseCount.get(r.survey_id) ?? 0) + 1);
  // Tipo exibido (NPS/Personalizada): olha só a primeira pergunta — não é uma coluna/arquitetura nova, é só
  // rótulo visual. O modelo de dados continua o mesmo pra qualquer tipo de pesquisa (ver survey_questions.type).
  const firstQuestionType = new Map<string, string>();
  for (const q of questionRows ?? []) if (!firstQuestionType.has(q.survey_id)) firstQuestionType.set(q.survey_id, q.type);
  const tipoLabel = (id: string) => (firstQuestionType.get(id) === "nps" ? "NPS" : "Personalizada");
  const validade = (s: { expires_at: string | null; max_responses: number | null }) =>
    s.expires_at ? `Até ${when(s.expires_at)}` : s.max_responses ? `Até ${formatInt(s.max_responses)} respostas` : "Sem data de encerramento";

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        crumbs={[{ label: "NPS", href: `/c/${slug}/nps` }, { label: "Pesquisas" }]}
        title="Pesquisas"
        actions={
          <form action={createSurvey}>
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="name" value="Nova pesquisa" /><input type="hidden" name="mode" value="identificada" />
            <button className="flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-black"><PlusIcon /> Nova pesquisa</button>
          </form>
        }
      />
      <Notice message={aviso} />
      <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-lg font-semibold">NPS Padrão</h2>
          <p className="max-w-2xl text-sm text-muted">
            A pesquisa padrão da Naya: nota de 0 a 10 mais os pontos de contato. Cada cliente recebe um link individual.
            {npsAuto && <> Hoje a máquina “Pesquisa de satisfação” {npsAuto.active ? "está ligada e envia" : "está desligada; quando ligar, envia"}{" "}
              <b>{npsAutoSurvey?.name ? `a pesquisa “${npsAutoSurvey.name}”` : "o NPS Padrão"}</b>.</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <Link href={`/c/${slug}/nps`} className={ghostButtonClass}>Ver resultados</Link>
          <Link href={`/c/${slug}/configuracoes/atendimento`} className={ghostButtonClass}>Pontos de contato</Link>
          {npsAuto && <Link href={`/c/${slug}/maquinas/${npsAuto.id}`} className={ghostButtonClass}>Máquina de envio</Link>}
        </div>
      </section>
      <nav className="flex flex-wrap gap-5 border-b border-line text-sm" aria-label="Status">
        {TABS.map((t) => (
          <Link key={t.key} href={`/c/${slug}/nps/pesquisas?status=${t.key}`} aria-current={t.key === status ? "page" : undefined}
            className={`-mb-px border-b-2 px-0.5 pb-2.5 ${t.key === status ? "border-ink font-semibold text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {t.label} ({statusCounts[t.key]})
          </Link>
        ))}
      </nav>
      {(list ?? []).length === 0 ? (
        <Empty>
          Nenhuma pesquisa {STATUS[status].label.toLowerCase()} ainda.
          {!!draftCount && (
            <> Você tem {draftCount} em{" "}
              <Link href={`/c/${slug}/nps/pesquisas?status=rascunho`} className="text-accent hover:underline">Rascunhos</Link>
              {" "}— publique uma para ela aparecer aqui.
            </>
          )}
        </Empty>
      ) : (
        <div className="relative overflow-x-auto rounded-2xl border border-line bg-surface">{/* relative: o texto só para leitor de tela ("Ações") fica dentro da rolagem, sem alargar a página no celular */}
          <table className="w-full min-w-[880px] text-sm">
            <thead className="border-b border-line text-left text-muted">
              <tr>
                <th className="px-4 py-3 font-normal">Pesquisa</th>
                <th className="px-4 py-3 font-normal">Tipo</th>
                <th className="px-4 py-3 font-normal">Status</th>
                <th className="px-4 py-3 font-normal">Respostas</th>
                <th className="px-4 py-3 font-normal">Validade</th>
                <th className="px-4 py-3 font-normal"><span className="sr-only">Ações</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(list ?? []).map((s) => (
                <tr key={s.id} className="hover:bg-accent-soft/40">
                  <td className="px-4 py-3">
                    <Link href={`/c/${slug}/nps/pesquisas/${s.id}/editar`} className="font-medium hover:text-accent">{s.name}</Link>
                    <div className="flex items-center gap-1 text-xs text-muted">
                      {s.mode === "anonima" ? <GlobeIcon size={11} /> : <PersonIcon size={11} />}
                      {s.mode === "anonima" ? "Anônima (QR Code)" : "Identificada"} · criada em {when(s.created_at)}
                    </div>
                  </td>
                  <td className="px-4 py-3"><Pill tone="muted">{tipoLabel(s.id)}</Pill></td>
                  <td className="px-4 py-3"><Pill tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Pill></td>
                  <td className="px-4 py-3 text-muted">{formatInt(responseCount.get(s.id) ?? 0)}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted">{validade(s)}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-nowrap items-center justify-end gap-1.5 whitespace-nowrap">
                      <Link href={`/c/${slug}/nps/pesquisas/${s.id}/editar`} className={`${ghostButtonClass} px-2.5 py-1 text-xs`}>Editar</Link>
                      <Link href={`/c/${slug}/nps/pesquisas/${s.id}/compartilhar`} className={`${ghostButtonClass} px-2.5 py-1 text-xs`}>Compartilhar</Link>
                      <Link href={`/c/${slug}/nps/pesquisas/${s.id}/resultados`} className={`${ghostButtonClass} px-2.5 py-1 text-xs`}>Resultados</Link>
                      <details className="group relative">
                        <summary className="flex size-7 cursor-pointer list-none items-center justify-center rounded-lg text-muted hover:bg-ground hover:text-ink [&::-webkit-details-marker]:hidden" title="Mais ações">⋯</summary>
                        <div className="absolute right-0 z-10 mt-1 flex w-44 flex-col overflow-hidden rounded-lg border border-line bg-surface py-1 text-xs shadow-lg">
                          <form action={duplicateSurvey}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><button className="w-full px-3 py-1.5 text-left hover:bg-ground">Duplicar</button></form>
                          {status === "rascunho" && <>
                            <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="ativa" /><button className="w-full px-3 py-1.5 text-left font-medium text-accent hover:bg-ground">Publicar</button></form>
                            <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="arquivada" /><button className="w-full px-3 py-1.5 text-left text-bad hover:bg-ground">Arquivar</button></form>
                          </>}
                          {status === "ativa" && <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="encerrada" /><button className="w-full px-3 py-1.5 text-left text-bad hover:bg-ground">Encerrar</button></form>}
                          {status === "encerrada" && <>
                            <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="ativa" /><button className="w-full px-3 py-1.5 text-left text-accent hover:bg-ground">Reabrir</button></form>
                            <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="arquivada" /><button className="w-full px-3 py-1.5 text-left text-bad hover:bg-ground">Arquivar</button></form>
                          </>}
                        </div>
                      </details>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
