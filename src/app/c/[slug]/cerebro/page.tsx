import { answerPending, dismissPending, saveBrainItem, saveQuestionnaire } from "../actions";
import { Card, Empty, PageHeader, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { SECTIONS } from "@/lib/brain";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay } from "@/lib/format";
import { brainMaturity } from "@/lib/metrics";
import { createClient } from "@/lib/supabase/server";

type Item = { id: string; key: string | null; layer: string; question: string | null; answer: string; source: string; version: number; updated_at: string };

export default async function Cerebro({ params }: PageProps<"/c/[slug]/cerebro">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [m, perms, { data: items }, { data: pending }] = await Promise.all([
    brainMaturity(client.id), myPerms(client.id),
    supabase.from("brain_items").select("id, key, layer, question, answer, source, version, updated_at").eq("client_id", client.id).order("created_at"),
    supabase.from("brain_pending").select("id, kind, question, suggested_answer, created_at").eq("client_id", client.id).eq("status", "aberta").order("created_at", { ascending: false }),
  ]);
  const all = (items ?? []) as Item[];
  const byKey = new Map(all.filter((i) => i.key).map((i) => [i.key!, i]));
  const faqs = all.filter((i) => i.layer === "faq");
  const canEdit = hasPerm(perms, "cerebro");

  return (
    <>
      <PageHeader eyebrow={client.name} title="Cérebro da Naya" subtitle="Tudo o que a IA sabe sobre a empresa. Ela só responde o que está aqui; o resto vai para a equipe." />

      <div className="mb-6 grid gap-4 lg:grid-cols-[260px_1fr]">
        <Card>
          <div className="flex flex-col items-center gap-2 py-2">
            <div className="grid size-32 place-items-center rounded-full" style={{ background: `conic-gradient(var(--color-accent) ${m.score * 3.6}deg, var(--accent-soft) 0)` }}>
              <div className="grid size-24 place-items-center rounded-full bg-surface font-display text-3xl font-bold">{m.score}%</div>
            </div>
            <p className="text-center text-sm text-muted">quanto a Naya já conhece a empresa</p>
          </div>
        </Card>
        <Card title="Próximos passos">
          {m.next_steps.length ? (
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">{m.next_steps.map((s) => <li key={s}>{s}</li>)}</ol>
          ) : <p className="text-sm text-ok">O Cérebro está completo. 🎉</p>}
          <p className="mt-3 text-xs text-muted">{m.faqs} perguntas frequentes · {m.offerings} serviços · {m.documents} documentos</p>
        </Card>
      </div>

      <Card title={`Ensine a Naya (${pending?.length ?? 0})`} className="mb-6">
        <p className="mb-3 text-sm text-muted">Perguntas que a IA não soube responder. Responda uma vez e ela nunca mais precisa perguntar.</p>
        {pending?.length ? (
          <ul className="flex flex-col gap-3">
            {pending.map((p) => (
              <li key={p.id} className="rounded-xl border border-line p-4">
                <p className="mb-2 flex flex-wrap items-center gap-2 font-medium">“{p.question}” <Pill tone={p.kind === "sugestao_faq" ? "brand" : "warn"}>{p.kind === "sugestao_faq" ? "Sugestão das conversas" : "Sem resposta"}</Pill><span className="text-xs font-normal text-muted">{formatDay(p.created_at)}</span></p>
                {canEdit && (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <form action={answerPending.bind(null, slug, p.id)} className="flex flex-1 flex-col gap-2 sm:flex-row">
                      <input name="answer" required defaultValue={p.suggested_answer ?? ""} placeholder="Escreva a resposta" className={inputClass} />
                      <button className={buttonClass}>Aprovar resposta</button>
                    </form>
                    <form action={dismissPending.bind(null, slug, p.id)}><button className={ghostButtonClass}>Descartar</button></form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : <Empty>Nenhuma pergunta pendente.</Empty>}
      </Card>

      <div className="flex flex-col gap-6">
        {SECTIONS.map((sec) => (
          <Card key={sec.title} title={sec.title}>
            <p className="mb-4 text-sm text-muted">{sec.intro}</p>
            <div className="flex flex-col gap-4">
              {sec.questions.map((q) => {
                const it = byKey.get(q.key);
                return (
                  <form key={q.key} action={saveQuestionnaire.bind(null, slug, q.key, q.layer, q.label)} className="flex flex-col gap-1.5">
                    <label className="flex items-center gap-2 text-sm font-medium" htmlFor={`q-${q.key}`}>
                      {q.label} {!it?.answer && <Pill tone="warn">Falta</Pill>}
                    </label>
                    <span className="text-xs text-muted">{q.hint}</span>
                    <textarea id={`q-${q.key}`} name="answer" rows={2} defaultValue={it?.answer ?? ""} disabled={!canEdit} className={inputClass} />
                    {canEdit && <button className={`${ghostButtonClass} self-start`}>Salvar</button>}
                  </form>
                );
              })}
            </div>
          </Card>
        ))}

        <Card title={`Perguntas frequentes (${faqs.length})`}>
          <p className="mb-4 text-sm text-muted">Respostas aprovadas. Quando a pergunta do cliente é igual, a Naya responde na hora, sem gastar IA.</p>
          <ul className="flex flex-col gap-3">
            {faqs.map((f) => (
              <li key={f.id}>
                <form action={saveBrainItem.bind(null, slug, f.id)} className="flex flex-col gap-2 rounded-xl border border-line p-4">
                  <input name="question" defaultValue={f.question ?? ""} disabled={!canEdit} className={`${inputClass} font-medium`} />
                  <textarea name="answer" rows={2} defaultValue={f.answer} disabled={!canEdit} className={inputClass} />
                  <span className="flex items-center justify-between text-xs text-muted">
                    <span>{f.source === "suggested" ? "Sugerida a partir das conversas" : "Cadastrada pela equipe"} · versão {f.version}</span>
                    {canEdit && <button className={ghostButtonClass}>Salvar</button>}
                  </span>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
