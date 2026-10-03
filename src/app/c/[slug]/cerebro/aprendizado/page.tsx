import { answerPending, dismissPending } from "../actions";
import { buttonClass, Card, Empty, ghostButtonClass, inputClass, Notice } from "@/components/ui";
import { loadBrain } from "@/lib/brain-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

// Aprendizado: o que a Naya percebeu nas conversas e quer que você confira antes de virar conhecimento (Detectar → Sugerir → Revisar → Aprovar).
// Hoje mostra as sugestões vindas da IA e das respostas da equipe; frequência, agrupamento e fonte entram numa etapa própria.
export default async function BrainLearning({ params, searchParams }: PageProps<"/c/[slug]/cerebro/aprendizado">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const [brain, perms] = await Promise.all([loadBrain(client.id), myPerms(client.id)]);
  const canEdit = hasPerm(perms, "cerebro");
  const hidden = (<><input type="hidden" name="slug" value={slug} /><input type="hidden" name="back" value="cerebro/aprendizado" /></>);

  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      {brain.pending.length === 0 ? (
        <Card title="Aprendizado" note="a Naya aprende com as conversas, e você aprova">
          <Empty>Nenhuma sugestão agora. Quando a IA responder algo que a Naya ainda não sabia, ou a equipe responder uma pergunta nova, a sugestão aparece aqui para você conferir.</Empty>
        </Card>
      ) : (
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
    </div>
  );
}
