import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { MODULE_OFF_RUN_REASON } from "@/lib/maquinas-rules";
import { type CancelledRun, planReconcile, type ReconcilePlan } from "@/lib/module-reconcile";

// Agenda: lê e reabre as tarefas que o módulo desligado cancelou. Roda com a chave do servidor, SÓ depois de a ação conferir is_staff().
const PAGE = 1000;
const CHUNK = 200;

async function cancelledByModule(clientId: string): Promise<CancelledRun[]> {
  const db = createAdminClient();
  const out: CancelledRun[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("automation_runs")
      .select("id, due_at, automations!automation_runs_automation_id_fkey!inner(kind, active, archived_at)") // automation_runs tem duas FKs para automations (id e client_id+id): sem a dica o PostgREST recusa por ambiguidade
      .eq("client_id", clientId).eq("status", "cancelado").eq("reason", MODULE_OFF_RUN_REASON)
      .order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      const a = (Array.isArray(r.automations) ? r.automations[0] : r.automations) as { kind: string; active: boolean; archived_at: string | null };
      out.push({ id: r.id as string, due_at: r.due_at as string, kind: a.kind, automation_active: a.active, automation_archived: a.archived_at !== null });
    }
    if ((data?.length ?? 0) < PAGE) return out;
  }
}

export async function previewAgendaReconcile(clientId: string): Promise<ReconcilePlan> {
  return planReconcile(await cancelledByModule(clientId));
}

// Reabre as tarefas do plano (status volta a 'agendado', sem motivo). A condição status/reason no UPDATE evita mexer numa tarefa que mudou
// no meio do caminho; rodar de novo não repete nada. Registra o evento 'reconciled' no histórico.
export async function applyAgendaReconcile(clientId: string, byUser: string): Promise<{ reopened: number; plan: ReconcilePlan }> {
  const db = createAdminClient();
  const plan = await previewAgendaReconcile(clientId);
  let reopened = 0;
  for (let i = 0; i < plan.reopen.length; i += CHUNK) {
    const { data, error } = await db.from("automation_runs").update({ status: "agendado", reason: null })
      .in("id", plan.reopen.slice(i, i + CHUNK)).eq("client_id", clientId).eq("status", "cancelado").eq("reason", MODULE_OFF_RUN_REASON).select("id");
    if (error) throw new Error(error.message);
    reopened += data?.length ?? 0;
  }
  await db.from("client_module_events").insert({
    client_id: clientId, module_key: "agenda", action: "reconciled", by_user: byUser,
    summary: { reopened, past_due: plan.pastDue, inactive: plan.inactive, total: plan.total, by_kind: plan.byKind },
  });
  return { reopened, plan };
}
