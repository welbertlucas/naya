import Link from "next/link";
import type { Readiness } from "@/lib/agenda-ui";
import { Card, ghostButtonClass } from "@/components/ui";

// "Agenda pronta?": o que falta para a equipe começar a marcar, com atalho para resolver cada item.
// Sem tudo certo mostra o checklist; com tudo certo vira uma linha discreta.
export function AgendaReadinessCard({ slug, readiness }: { slug: string; readiness: Readiness }) {
  const base = `/c/${slug}/configuracoes`;
  const online = readiness.online;
  const onlineNote = (
    <p className="text-xs text-muted">
      <strong className="font-medium text-ink">Agendamento online: {online.enabled ? "ligado" : "desligado"}.</strong>{" "}
      {online.enabled
        ? "A página de agendamento e o agendamento pelo chat estão liberados."
        : "É uma escolha à parte: a equipe já agenda por aqui sem ele. Ligue para liberar a página de agendamento e o agendamento pelo chat."}{" "}
      <Link href={`${base}/atendimento#agendamento-online`} className="text-accent hover:underline">Ajustar</Link>
    </p>
  );

  const alerts = readiness.alerts.length > 0 && (
    <ul className="flex flex-col gap-1 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
      {readiness.alerts.map((a) => (
        <li key={a.offeringId}>⚠ {a.message} <Link href={`${base}/${a.kind === "sem_profissional" ? "cadastros" : "atendimento#agenda"}`} className="underline">Resolver</Link></li>
      ))}
    </ul>
  );

  if (readiness.ready) {
    return (
      <div className="flex flex-col gap-1.5 rounded-lg bg-ok-soft px-4 py-2.5 text-sm text-ok">
        <p><strong>Agenda pronta para receber agendamentos.</strong> {readiness.items[0].detail}</p>
        {alerts}
        <div className="text-ink">{onlineNote}</div>
      </div>
    );
  }
  const missing = readiness.items.filter((i) => !i.ok).length;
  return (
    <Card title="Agenda pronta?" note={missing === 1 ? "falta 1 passo" : `faltam ${missing} passos`}>
      <p className="text-sm text-muted">Antes de agendar, confira estes cadastros. Isso vale para a equipe, para a Naya e para o agendamento online.</p>
      <ul className="flex flex-col divide-y divide-line">
        {readiness.items.map((i) => (
          <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span aria-hidden className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs ${i.ok ? "bg-ok-soft text-ok" : "border border-line text-muted"}`}>{i.ok ? "✓" : ""}</span>
              <div className="min-w-0">
                <p className="text-sm font-medium">{i.title}<span className="sr-only">{i.ok ? " — feito" : " — falta"}</span></p>
                <p className="text-xs text-muted">{i.detail}</p>
              </div>
            </div>
            {!i.ok && <Link href={`${base}/${i.fix}${i.fix === "atendimento" ? "#agenda" : ""}`} className={ghostButtonClass}>{i.action}</Link>}
          </li>
        ))}
      </ul>
      {alerts}
      {onlineNote}
      <p className="text-xs text-muted">Esta lista confere os cadastros. Os horários livres de cada dia também dependem do que já está marcado.</p>
    </Card>
  );
}
