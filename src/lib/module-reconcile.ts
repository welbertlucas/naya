// Reativação de módulo sem retroagir: quais tarefas canceladas porque o módulo estava desligado podem voltar para a fila (regras puras).
// O banco não reabre nada sozinho ao religar (evita disparo em massa); a equipe Naya vê a prévia e confirma ("reconciliar").
// Voltam só as que ainda estão no futuro e cuja máquina continua ativa. A hora de enviar o worker confere de novo se o gatilho ainda vale.
export type CancelledRun = { id: string; due_at: string; kind: string; automation_active: boolean; automation_archived: boolean };

export type ReconcilePlan = {
  reopen: string[]; // ids das tarefas que voltam para a fila
  byKind: Record<string, number>; // o que volta, por tipo de máquina
  pastDue: number; // já passaram do horário: não voltam (não retroagir)
  inactive: number; // a máquina está desligada ou arquivada: não volta
  total: number;
};

export function planReconcile(runs: readonly CancelledRun[], now = Date.now()): ReconcilePlan {
  const plan: ReconcilePlan = { reopen: [], byKind: {}, pastDue: 0, inactive: 0, total: runs.length };
  for (const r of runs) {
    if (!r.automation_active || r.automation_archived) { plan.inactive++; continue; }
    if (Date.parse(r.due_at) <= now) { plan.pastDue++; continue; }
    plan.reopen.push(r.id);
    plan.byKind[r.kind] = (plan.byKind[r.kind] ?? 0) + 1;
  }
  return plan;
}

const KIND_LABEL: Record<string, string> = {
  confirmacao: "Confirmações", lembrete: "Lembretes", falta: "Mensagens de falta", falta_deteccao: "Detecção de falta",
  lead_sem_agendamento: "Follow-up sem agendamento", personalizada: "Máquinas personalizadas",
};
export const kindLabel = (kind: string) => KIND_LABEL[kind] ?? kind;

// Só reconcilia módulo que está de fato ativo agora (ligado e dentro do vencimento).
export const canReconcile = (view: { status: string; expired: boolean }) => view.status === "enabled" && !view.expired;
