import { answerPending, deleteFaq, dismissPending, saveFaq } from "../actions";
import { buttonClass, Card, Field, ghostButtonClass, inputClass, Notice } from "@/components/ui";
import { loadBrain, type BrainFaq } from "@/lib/brain-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

// Perguntas e respostas (como no Motriz) + "Ensine a Naya": o que ela não soube responder nas conversas.
export default async function BrainFaqs({ params, searchParams }: PageProps<"/c/[slug]/cerebro/perguntas">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const [brain, perms] = await Promise.all([loadBrain(client.id), myPerms(client.id)]);
  const canEdit = hasPerm(perms, "cerebro");
  const drafts = brain.faqs.filter((f) => !f.approved);
  const approved = brain.faqs.filter((f) => f.approved);
  const hidden = (<><input type="hidden" name="slug" value={slug} /><input type="hidden" name="back" value="cerebro/perguntas" /></>);

  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      {brain.pending.length > 0 && (
        <Card title="Ensine a Naya" note="o que ela não soube e o que a IA respondeu nas conversas">
          <ul className="flex flex-col divide-y divide-line">
            {brain.pending.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 py-3">
                <div className="font-medium">“{p.question}” <span className="text-xs font-normal text-muted">· {p.kind === "sugestao_faq" ? (p.origin === "equipe" ? "a equipe respondeu assim: confira e aprove" : "a IA respondeu assim: confira e aprove") : "sem resposta"} · {day(p.created_at)}</span></div>
                {canEdit && (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <form action={answerPending} className="flex flex-1 flex-col gap-2 sm:flex-row">
                      {hidden}<input type="hidden" name="id" value={p.id} />
                      {p.suggested_answer
                        ? <textarea name="answer" required rows={3} defaultValue={p.suggested_answer} className={`${inputClass} flex-1`} />
                        : <input name="answer" required placeholder="Escreva a resposta" className={`${inputClass} flex-1`} />}
                      <button className={buttonClass}>Aprovar resposta</button>
                    </form>
                    <form action={dismissPending}>{hidden}<input type="hidden" name="id" value={p.id} /><button className={ghostButtonClass}>Descartar</button></form>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">Responda uma vez e a Naya nunca mais precisa perguntar para a equipe. As sugestões vêm das respostas que a IA deu nas conversas: confira antes de aprovar (preços e promoções mudam). Aprovada, a Naya responde sozinha, sem IA e sem custo, inclusive no idioma em que foi perguntado.</p>
        </Card>
      )}

      {canEdit && (
        <Card title="Nova pergunta e resposta">
          <form action={saveFaq} className="flex flex-col gap-2">
            {hidden}
            <Field label="Pergunta do cliente"><input name="question" required placeholder="Ex.: Vocês parcelam?" className={inputClass} /></Field>
            <Field label="Resposta (como a Naya deve responder)"><textarea name="answer" required rows={3} className={inputClass} /></Field>
            <button className={`${buttonClass} self-start`}>Adicionar</button>
          </form>
        </Card>
      )}

      {drafts.length > 0 && (
        <Card title="Para revisar" note="só valem depois de aprovadas">
          <ul className="flex flex-col divide-y divide-line">
            {drafts.map((f) => <FaqItem key={f.id} faq={f} hidden={hidden} canEdit={canEdit} draft />)}
          </ul>
        </Card>
      )}

      <Card title="Aprovadas" note={`${approved.length} pergunta(s) que a Naya usa`}>
        <ul className="flex flex-col divide-y divide-line">
          {approved.map((f) => <FaqItem key={f.id} faq={f} hidden={hidden} canEdit={canEdit} />)}
          {approved.length === 0 && <li className="py-3 text-sm text-muted">Nenhuma ainda.</li>}
        </ul>
      </Card>
    </div>
  );
}

function FaqItem({ faq, hidden, canEdit, draft }: { faq: BrainFaq; hidden: React.ReactNode; canEdit: boolean; draft?: boolean }) {
  return (
    <li className="flex flex-col gap-2 py-3">
      <div>
        <div className="font-medium">{faq.question} {faq.source === "suggested" && <span className="ml-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent-ink">aprendida nas conversas</span>}</div>
        <p className="whitespace-pre-wrap text-sm text-muted">{faq.answer}</p>
      </div>
      {canEdit && (
        <details open={draft}>
          <summary className="cursor-pointer text-xs text-accent">{draft ? "Revisar" : "Editar"}</summary>
          <form action={saveFaq} className="mt-2 flex flex-col gap-2">
            {hidden}
            <input type="hidden" name="id" value={faq.id} />
            <input name="question" defaultValue={faq.question} required className={inputClass} />
            <textarea name="answer" defaultValue={faq.answer} required rows={3} className={inputClass} />
            <div className="flex flex-wrap items-center gap-2">
              <button className={buttonClass}>{draft ? "Aprovar" : "Salvar"}</button>
              <button formAction={deleteFaq} className="rounded-lg border border-line px-3 py-1.5 text-sm text-bad hover:bg-bad-soft">{draft ? "Descartar" : "Remover"}</button>
            </div>
          </form>
        </details>
      )}
    </li>
  );
}
