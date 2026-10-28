import "server-only";
import { deliverToChannel } from "@/lib/core";
import { latestDeliverableConversation } from "@/lib/conversation-pick";
import { loadBusinessHours } from "@/lib/business-hours";
import { isBusinessOpen, isQuietNow, nextAllowedSend, type BusinessHours } from "@/lib/core-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { retryOnceOnFutureJwt } from "@/lib/transient-auth";

type Db = ReturnType<typeof createAdminClient>;
type Task = { id: string; client_id: string; contact_id: string; message: string | null; media_url: string | null };
type Outcome = "sent" | "canceled" | "postponed" | "failed";

export type ProcessResult = { processed: number; sent: number; canceled: number; postponed: number; failed: number };

// Consumidor da fila crm_tasks (kind='mensagem_ia'): pega um lote já reivindicado de forma atômica por
// claim_crm_tasks (for update skip locked, no banco — duas execuções do cron nunca pegam a mesma linha) e manda
// cada mensagem pelo canal do contato, reaproveitando deliverToChannel (a mesma função que as automações de
// lembrete/confirmação/encerramento já usam e que já funciona em produção). Nunca cria conversa nova: se o
// contato não tiver nenhuma, a tarefa vai para 'falhou' em vez de ficar tentando pra sempre.
export async function processDueMensagemIa(batch = 20): Promise<ProcessResult> {
  const db = createAdminClient();
  // Repetir o claim é seguro: o 401 vem do gateway antes de a função rodar (nada foi reivindicado) e, mesmo que uma resposta se perdesse,
  // a tarefa em 'processando' volta sozinha após 10 min (claim_crm_tasks), sem duplicar. Erro no claim NUNCA vira "fila vazia".
  const { data: tasks, error } = await retryOnceOnFutureJwt(
    () => db.rpc("claim_crm_tasks", { batch }),
    () => console.warn("mensagem-ia: claim_crm_tasks recusado com JWT no futuro; tentando mais uma vez"),
  );
  if (error) {
    console.error(`mensagem-ia: falha ao reivindicar tarefas (claim_crm_tasks): ${String(error.message).slice(0, 200)}`);
    throw new Error("claim_crm_tasks falhou");
  }
  const result: ProcessResult = { processed: tasks?.length ?? 0, sent: 0, canceled: 0, postponed: 0, failed: 0 };
  for (const task of (tasks ?? []) as Task[]) {
    // Uma exceção não tratada aqui nunca pode abortar o resto do lote — sem isto, as tarefas seguintes ficariam
    // presas em "processando" até o reclaim de 10min do claim, mesmo tendo sido reivindicadas sem problema.
    const outcome = await processOne(db, task).catch(async (e) => {
      await db.from("crm_tasks").update({ status: "falhou", last_error: String((e as Error)?.message ?? e) }).eq("id", task.id);
      return "failed" as Outcome;
    });
    result[outcome]++;
  }
  return result;
}

async function processOne(db: Db, task: Task): Promise<Outcome> {
  const cancel = async (reason: string): Promise<Outcome> => {
    await db.from("crm_tasks").update({ status: "cancelada", last_error: reason, done_at: new Date().toISOString(), done_by_name: "Naya" }).eq("id", task.id);
    return "canceled";
  };
  const fail = async (reason: string): Promise<Outcome> => {
    await db.from("crm_tasks").update({ status: "falhou", last_error: reason }).eq("id", task.id);
    return "failed";
  };

  const [{ data: contact }, conv, { data: client }, { data: settings }] = await Promise.all([
    db.from("contacts").select("opted_out_at").eq("id", task.contact_id).maybeSingle(),
    // Conversa mais recente do contato, qualquer status (mesmo critério já usado em createNpsInvite) — nunca
    // cria uma nova: sem conversa existente, não dá pra mandar a primeira mensagem de forma proativa hoje.
    latestDeliverableConversation(db, task.client_id, task.contact_id),
    db.from("clients").select("timezone").eq("id", task.client_id).maybeSingle(),
    db.from("client_settings").select("quiet_start, quiet_end, booking_days, booking_open, booking_close").eq("client_id", task.client_id).maybeSingle(),
  ]);
  // Revalida na hora do envio, não confia no que foi checado quando a tarefa foi criada (o contato pode ter
  // pedido pra sair depois) — mesmo cuidado que processDueAutomations já tem.
  if (contact?.opted_out_at) return cancel("Contato pediu para não receber mensagens.");
  if (!conv) return fail("Contato sem conversa existente.");

  if (client && settings) {
    const business: BusinessHours = await loadBusinessHours(db, task.client_id, settings);
    const outOfHours = isQuietNow(new Date(), client.timezone, settings.quiet_start, settings.quiet_end) || !isBusinessOpen(new Date(), client.timezone, business);
    if (outOfHours) {
      const send_after = nextAllowedSend(new Date(), client.timezone, { start: settings.quiet_start, end: settings.quiet_end }, business).toISOString();
      await db.from("crm_tasks").update({ status: "fila", claimed_at: null, send_after }).eq("id", task.id);
      return "postponed";
    }
  }

  const sent = await deliverToChannel(task.client_id, conv.id, { text: task.message ?? "", imageUrl: task.media_url }, { author: "sistema", payload: { origem: "radar" } });
  if (!sent) return fail("Canal desconectado ou sem identidade do contato.");
  if (!sent.ok) return fail(sent.error);

  await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", conv.id);
  await db.from("crm_tasks").update({ status: "enviada", done_at: new Date().toISOString(), done_by_name: "IA" }).eq("id", task.id);
  return "sent";
}
