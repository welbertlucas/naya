import Link from "next/link";
import { TrainTabs } from "@/components/train-tabs";
import { saveAnswers } from "../actions";
import { buttonClass, Card, ghostButtonClass, Notice } from "@/components/ui";
import { SECTIONS } from "@/lib/brain";
import { loadBrain } from "@/lib/brain-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

// Treinar → Dados do negócio (antes "Questionário"): preenchimento guiado, uma etapa por vez. O nome mudou para não confundir com o módulo Questionários.
export default async function BrainQuestionnaire({ params, searchParams }: PageProps<"/c/[slug]/cerebro/questionario">) {
  const { slug } = await params;
  const { etapa, aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const [brain, perms] = await Promise.all([loadBrain(client.id), myPerms(client.id)]);
  const canEdit = hasPerm(perms, "cerebro");
  const current = SECTIONS.find((s) => s.key === etapa) ?? SECTIONS[0];
  const index = SECTIONS.indexOf(current);
  const base = `/c/${slug}/cerebro/questionario`;

  return (
    <div className="flex flex-col gap-4">
      <TrainTabs slug={slug} active="dados" />
      <Notice message={aviso} />
      <nav aria-label="Etapas dos dados do negócio" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {SECTIONS.map((s, i) => {
          const got = s.questions.filter((q) => brain.answers.get(q.key)?.answer?.trim()).length;
          const full = got === s.questions.length;
          return (
            <Link key={s.key} href={`${base}?etapa=${s.key}`} aria-current={s.key === current.key ? "step" : undefined}
              className={`flex flex-col gap-1 rounded-xl border p-3 text-sm ${s.key === current.key ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-accent"}`}>
              <span className="flex items-center justify-between font-mono text-xs text-muted">{String(i + 1).padStart(2, "0")}<span className={full ? "text-ok" : ""}>{full ? "✓" : `${got}/${s.questions.length}`}</span></span>
              <span className="font-medium">{s.title}</span>
            </Link>
          );
        })}
      </nav>

      <Card title={`${index + 1}. ${current.title}`} note={current.intro}>
        <form action={saveAnswers} className="flex flex-col gap-5">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="section" value={current.key} />
          <input type="hidden" name="back" value={`cerebro/questionario?etapa=${current.key}`} />
          {current.questions.map((q) => {
            const a = brain.answers.get(q.key);
            return (
              <label key={q.key} className="flex flex-col gap-1.5">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{q.label}{(q.weight ?? 1) > 1 && <span className="ml-1 text-xs text-accent">importante</span>}</span>
                  {a && <span className="text-xs text-muted">atualizado em {day(a.updated_at)}</span>}
                </span>
                <span className="text-xs text-muted">{q.hint}</span>
                <textarea name={q.key} rows={3} defaultValue={a?.answer ?? ""} disabled={!canEdit} className="rounded-lg border border-line bg-ground px-3 py-2 text-sm" />
              </label>
            );
          })}
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              {index < SECTIONS.length - 1 && <button name="seguir" value="1" className={buttonClass}>Salvar e seguir para “{SECTIONS[index + 1].title}”</button>}
              <button className={index < SECTIONS.length - 1 ? ghostButtonClass : buttonClass}>Salvar</button>
            </div>
          )}
          <p className="text-xs text-muted">Escreva como explicaria para uma atendente nova. Deixe em branco o que não se aplica. Preços e serviços não precisam ser digitados aqui: vêm do catálogo.</p>
        </form>
      </Card>
    </div>
  );
}
