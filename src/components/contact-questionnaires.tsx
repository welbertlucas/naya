import { SendFromContact } from "@/components/send-questionnaire";
import { Card, Pill } from "@/components/ui";
import { formatDay } from "@/lib/format";

export type ContactAssignment = { id: string; status: string; created_at: string; answered_at: string | null; questionnaires: { name: string } | null; questionnaire_versions: { version: number | null } | null };

// Ficha do contato → Questionários: o estado de cada um (🔴 pendente = nunca enviado, 🟡 enviado, 🟢 respondido) e "+ Enviar questionário".
// Mostra SÓ o estado, nunca as respostas (elas ficam em Questionários → Respostas, com permissão própria).
export function ContactQuestionnaires({ slug, contact, assignments, options, sender }: {
  slug: string; contact: { id: string; name: string | null; email: string | null; hasWhatsapp: boolean; optedOut: boolean };
  assignments: ContactAssignment[]; options: { id: string; name: string }[]; sender: { own: boolean; address: string };
}) {
  const mark = (s: string) => (s === "respondido" ? ["ok", "🟢 Respondido"] : s === "enviado" ? ["brand", "🟡 Enviado"] : ["bad", "🔴 Pendente"]) as ["ok" | "brand" | "bad", string];
  const shown = assignments.filter((a) => a.status !== "cancelado");
  return (
    <Card id="questionarios" title="Questionários" note="pendências e respostas deste contato">
      {shown.length === 0 ? <p className="text-sm text-muted">Nenhum questionário enviado a este contato.</p> : (
        <ul className="divide-y divide-line text-sm">
          {shown.map((a) => { const [tone, label] = mark(a.status); return (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{a.questionnaires?.name ?? "Questionário"}{a.questionnaire_versions?.version ? <span className="text-xs text-muted"> · versão {a.questionnaire_versions.version}</span> : null}</span>
              <span className="flex items-center gap-2 text-xs text-muted"><Pill tone={tone}>{label}</Pill>{formatDay(a.answered_at ?? a.created_at)}</span>
            </li>); })}
        </ul>
      )}
      <div className="mt-3 border-t border-line pt-3"><SendFromContact slug={slug} contact={contact} questionnaires={options} sender={sender} /></div>
    </Card>
  );
}
