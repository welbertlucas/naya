import Link from "next/link";
import { createSurvey, duplicateSurvey, setSurveyStatus } from "./actions";
import { Empty, GlobeIcon, NoAccess, Notice, PersonIcon, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatInt } from "@/lib/format";
import { SURVEY_TEMPLATES } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";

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
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Pesquisas (NPS)" />;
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
      <nav className="flex gap-2 text-sm">
        <Link href={`/c/${slug}/nps`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Visão geral</Link>
        <Link href={`/c/${slug}/nps/pesquisas`} className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white">Pesquisas</Link>
        <Link href={`/c/${slug}/nps/respostas`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Respostas</Link>
      </nav>
      <Notice message={aviso} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-semibold">Pesquisas</h2>
        <details className="group relative">
          <summary className={`${buttonClass} list-none [&::-webkit-details-marker]:hidden`}>+ Nova pesquisa</summary>
          <div className="absolute right-0 z-10 mt-2 w-[420px] rounded-xl border border-line bg-surface p-4 shadow-lg">
            <p className="mb-3 text-sm font-medium">Crie do zero ou comece de um modelo (tudo fica editável depois)</p>
            <form action={createSurvey} className="flex flex-col gap-3">
              <input type="hidden" name="slug" value={slug} />
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Nome da pesquisa (só a equipe vê)</span>
                <input name="name" required maxLength={120} placeholder="Ex.: Qual modalidade você gostaria de ver na grade?" className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Modo</span>
                <select name="mode" defaultValue="identificada" className={inputClass}>
                  <option value="identificada">Identificada (envio para contatos)</option>
                  <option value="anonima">Anônima (link/QR público)</option>
                </select>
              </label>
              <button className={buttonClass}>Começar do zero</button>
            </form>
            <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
              {SURVEY_TEMPLATES.map((t) => (
                <form action={createSurvey} key={t.key}>
                  <input type="hidden" name="slug" value={slug} /><input type="hidden" name="name" value={t.label} />
                  <input type="hidden" name="mode" value="identificada" /><input type="hidden" name="template" value={t.key} />
                  <button className={ghostButtonClass}>{t.label}</button>
                </form>
              ))}
            </div>
          </div>
        </details>
      </div>
      <nav className="inline-flex overflow-hidden self-start rounded-lg border border-line bg-surface text-sm" aria-label="Status">
        {TABS.map((t) => (
          <Link key={t.key} href={`/c/${slug}/nps/pesquisas?status=${t.key}`} aria-current={t.key === status ? "page" : undefined} className={`px-3 py-1.5 ${t.key === status ? "bg-ink text-white" : "hover:bg-ground"}`}>{t.label} ({statusCounts[t.key]})</Link>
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
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[880px] text-sm">
            <thead className="border-b border-line text-left text-muted">
              <tr>
                <th className="px-4 py-3 font-normal">Pesquisa</th>
                <th className="px-4 py-3 font-normal">Tipo</th>
                <th className="px-4 py-3 font-normal">Modo</th>
                <th className="px-4 py-3 font-normal">Status</th>
                <th className="px-4 py-3 font-normal">Respostas</th>
                <th className="px-4 py-3 font-normal">Validade</th>
                <th className="px-4 py-3 font-normal">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(list ?? []).map((s) => (
                <tr key={s.id} className="hover:bg-accent-soft/40">
                  <td className="px-4 py-3">
                    <Link href={`/c/${slug}/nps/pesquisas/${s.id}/editar`} className="font-medium hover:text-accent">{s.name}</Link>
                    <div className="text-xs text-muted">criada {when(s.created_at)}</div>
                  </td>
                  <td className="px-4 py-3"><Pill tone="muted">{tipoLabel(s.id)}</Pill></td>
                  <td className="px-4 py-3 text-muted">
                    <span className="inline-flex items-center gap-1.5">{s.mode === "anonima" ? <GlobeIcon size={13} /> : <PersonIcon size={13} />} {s.mode === "anonima" ? "Anônima" : "Identificada"}</span>
                  </td>
                  <td className="px-4 py-3"><Pill tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Pill></td>
                  <td className="px-4 py-3 text-muted">{formatInt(responseCount.get(s.id) ?? 0)}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted">{validade(s)}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link href={`/c/${slug}/nps/pesquisas/${s.id}/editar`} className={`${ghostButtonClass} px-2.5 py-1 text-xs`}>Editar</Link>
                      <Link href={`/c/${slug}/nps/pesquisas/${s.id}/compartilhar`} className={`${ghostButtonClass} px-2.5 py-1 text-xs`}>Compartilhar</Link>
                      <Link href={`/c/${slug}/nps/pesquisas/${s.id}/resultados`} className={`${ghostButtonClass} px-2.5 py-1 text-xs`}>Resultados</Link>
                      <form action={duplicateSurvey}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><button className="text-xs text-muted hover:text-accent">Duplicar</button></form>
                      {status === "rascunho" && <>
                        <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="ativa" /><button className="text-xs font-medium text-accent hover:underline">📣 Publicar</button></form>
                        <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="arquivada" /><button className="text-xs text-muted hover:text-bad">Arquivar</button></form>
                      </>}
                      {status === "ativa" && <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="encerrada" /><button className="text-xs text-muted hover:text-bad">Encerrar</button></form>}
                      {status === "encerrada" && <>
                        <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="ativa" /><button className="text-xs text-muted hover:text-accent">Reabrir</button></form>
                        <form action={setSurveyStatus}><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="arquivada" /><button className="text-xs text-muted hover:text-bad">Arquivar</button></form>
                      </>}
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
