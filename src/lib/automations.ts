import "server-only";
import { deliverToChannel, whyNotDelivered } from "@/lib/core";
import { latestDeliverableConversation } from "@/lib/conversation-pick";
import { loadBusinessHours } from "@/lib/business-hours";
import { isBusinessOpen, isQuietNow, nextAllowedSend, type BusinessHours } from "@/lib/core-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensureNpsLink } from "@/lib/automacoes-rules";
import { hasNumberedOptions, resolveConfirmacaoText } from "@/lib/confirmacao-chat-rules";
import { CHANNEL_LABEL } from "@/lib/channels";
import { automationNeedsAgenda, dailyCapReached, hasUnfilledVariable, isMachineTrigger, MODULE_OFF_RUN_REASON, retryDelayMinutes, isEnsaioChannel, machineChannelKinds, triggerStillHolds, type MachineTrigger, windowClosedReason, whatsappWindowOpen } from "@/lib/maquinas-rules";
import { moduleAllowed } from "@/lib/module-access-data";
import type { Outbound } from "@/lib/channels/adapter";
import { FOLLOW_UP_KIND } from "@/lib/follow-up-rules";
import { machineStopSkip, STOP_UNREADABLE_REASON } from "@/lib/machine-stop";
import { isInsideInviteWindow } from "@/lib/invite-window";
import { AUSENCIA, AUSENCIA_REASON, ausenciaText, daysBetween, lastAccessOfKey } from "@/lib/evo/ausencia";
import { findWhatsAppConversation } from "@/lib/evo/outbound";
import { dayStart } from "@/lib/period";
import { automationSurveyGate } from "@/lib/survey-rules";
import { contactVars, renderTemplate } from "@/lib/templates";

type Db = ReturnType<typeof createAdminClient>;
type Step = { text?: string; after_hours?: number; template_id?: string };
// Tarefa de sistema que pertence às Conversas, não ao módulo Máquinas.
const CONVERSATION_KIND = "encerramento";
type Run = { automation_kind?: string; id: string; client_id: string; automation_id: string; contact_id: string; appointment_id: string | null; conversation_id: string | null; step: number; created_at: string; channel: string | null; event_key: string | null; attempts?: number; send_started_at?: string | null };
type Outcome = "sent" | "done" | "postponed" | "skipped" | "failed";
const REENGAGEMENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // falta detectada depois disso: corrige o status, não manda mensagem
const ENCERRAMENTO_AVISO_WINDOW_MS = 20 * 60 * 1000; // mesma janela do trigger messages_encerramento
const ENCERRAMENTO_FECHAR_DELAY_MS = 15 * 60 * 1000; // step 1 vence 15min depois do envio bem-sucedido do aviso

// Automações cujo automation_run representa um lembrete/aviso sobre um agendamento específico: antes de mandar,
// o agendamento precisa continuar marcado/confirmado (reconferido na hora, nunca só pelo due_at), e o envio
// respeita o horário de funcionamento da empresa além do silêncio. Não generalizar pra todo automation_run com
// appointment_id — falta (reengajamento) e falta_deteccao têm regra própria (disparam exatamente quando o
// agendamento NÃO está mais marcado/confirmado).
const NEEDS_VALID_APPOINTMENT = new Set(["lembrete", "confirmacao"]);

export type ProcessResult = { processed: number; sent: number; done: number; postponed: number; skipped: number; failed: number };

// Motor genérico do agendador de tarefas: pega um lote de automation_runs vencidos (reivindicados de forma
// atômica pela função claim_automation_runs, no banco — "for update skip locked" garante que duas execuções ao
// mesmo tempo nunca peguem a mesma linha) e resolve cada um, por kind.
//
// O motor NÃO decide quando nem o que agendar — isso é de quem cria a linha (lembrete, confirmação, detecção de
// falta, encerramento de conversa, NPS, sync do Naya Connect...). Aqui só ficam as regras que valem pra qualquer
// tarefa agendada de cada tipo. Três caminhos hoje: mandar mensagem (processMessage), detectar falta
// (processFaltaDeteccao, só corrige status, não manda mensagem) e encerrar conversa por inatividade
// (processEncerramento, duas fases: aviso manda mensagem, fechar só muda o status).
export async function processDueAutomations(batch = 20): Promise<ProcessResult> {
  const db = createAdminClient();
  const { data: runs } = await db.rpc("claim_automation_runs", { batch });
  const result: ProcessResult = { processed: runs?.length ?? 0, sent: 0, done: 0, postponed: 0, skipped: 0, failed: 0 };
  for (const run of (runs ?? []) as Run[]) {
    // Uma exceção não tratada em qualquer processXxx (não um {ok:false} já tratado, um throw de verdade) nunca
    // pode abortar o resto do lote — sem isto, as tarefas seguintes ficariam presas em "processando" até o
    // reclaim de 10min de claim_automation_runs, mesmo tendo sido reivindicadas sem problema nenhum.
    const outcome = await processOne(db, run).catch(async (e) => {
      await db.from("automation_runs").update({ status: "falhou", reason: String((e as Error)?.message ?? e) }).eq("id", run.id);
      return "failed" as Outcome;
    });
    result[outcome]++;
  }
  return result;
}

const MARK_RETRY_MS = 2 * 60 * 1000; // volta à fila logo (o cron roda a cada 5 min) quando a marca de início do envio não pôde ser gravada
const UNCERTAIN_REASON = "O canal não confirmou o envio (tempo esgotado). A mensagem pode ter chegado: confira na conversa antes de reenviar.";
const UNCERTAIN_RECLAIM_REASON = "O envio começou, mas o sistema foi interrompido antes de registrar o resultado. A mensagem pode ter chegado: confira na conversa antes de reenviar.";

// A janela de 24h do WhatsApp oficial: aberta só se o cliente escreveu nas últimas 24h.
async function whatsappWindowClosed(db: Db, conversationId: string): Promise<boolean> {
  const { data: lastIn } = await db.from("messages").select("created_at").eq("conversation_id", conversationId).eq("direction", "in")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return !whatsappWindowOpen(lastIn?.created_at ?? null, new Date());
}

async function markOutsideWindow(db: Db, run: Run, lastError: string | null = null, kind: string | null = "whatsapp"): Promise<Outcome> {
  await db.from("automation_runs").update({ status: "fora_da_janela", reason: windowClosedReason(kind), last_error: lastError, send_started_at: null }).eq("id", run.id);
  return "skipped"; // não é falha: a regra do canal impediu o envio
}

// Único ponto por onde as Máquinas mandam mensagem pelo canal. Marca o início do envio (send_started_at) para que uma execução
// travada nunca reenvie uma mensagem que pode ter saído, e traduz cada tipo de falha:
//   window → fora_da_janela (sem nova tentativa); transient (5xx/429, comprovadamente não entregue) → nova tentativa, até 3 no total;
//   uncertain (tempo esgotado) → envio_incerto, nunca reenviado sozinho; demais → falhou.
// "retry: false" desliga a nova tentativa (usado onde a etapa anterior ao envio não pode se repetir, como o convite do NPS).
async function sendFromRun(
  db: Db, run: Run, conversationId: string, msg: Outbound,
  record: { author: "ia" | "equipe" | "sistema"; payload?: Record<string, unknown> | null },
  opts: { retry?: boolean; transactional?: boolean } = {},
): Promise<{ sent: true; externalId: string | null } | { sent: false; outcome: Outcome }> {
  const finish = async (patch: Record<string, unknown>, outcome: Outcome) => {
    await db.from("automation_runs").update({ ...patch, send_started_at: null }).eq("id", run.id);
    return { sent: false as const, outcome };
  };
  // A marca precisa estar gravada ANTES de chamar o canal: é ela que impede um reclaim de reenviar uma mensagem que pode ter saído.
  // Se não der para gravar, o envio ainda NÃO começou: devolve a execução à fila (sem contar tentativa) e não chama o canal.
  // Se esta devolução também falhar, a execução fica em "processando" sem marca e o reclaim a pega depois de 10 min; como nada
  // foi enviado, isso também não duplica.
  const { error: markError } = await db.from("automation_runs").update({ send_started_at: new Date().toISOString() }).eq("id", run.id);
  if (markError) {
    await db.from("automation_runs").update({
      status: "agendado", claimed_at: null, due_at: new Date(Date.now() + MARK_RETRY_MS).toISOString(), send_started_at: null, // limpa: se a marca chegou a gravar sem o cliente saber, ela não pode virar um falso "incerto"
      last_error: `Não foi possível registrar o início do envio: ${markError.message}`.slice(0, 300),
    }).eq("id", run.id);
    return { sent: false, outcome: "postponed" };
  }
  const stamped = run.automation_kind ? { ...record, payload: { ...(record.payload ?? {}), origem: run.automation_kind } } : record; // a origem fica na mensagem: a IA sabe a que o contato está respondendo
  const sent = await deliverToChannel(run.client_id, conversationId, msg, stamped, opts.transactional ? { transactional: true } : undefined);
  if (!sent) return finish({ status: "falhou", reason: await whyNotDelivered(run.client_id, conversationId) }, "failed"); // nada chegou a sair
  if (sent.ok) return { sent: true, externalId: sent.externalId };
  if (sent.reason === "window") {
    const { data: conv } = await db.from("conversations").select("channels:channels!conversations_channel_id_fkey(kind)").eq("id", conversationId).eq("client_id", run.client_id).maybeSingle();
    const kind = (conv as { channels?: { kind?: string } | null } | null)?.channels?.kind ?? null;
    return { sent: false, outcome: await markOutsideWindow(db, run, sent.error, kind) };
  }
  if (sent.reason === "uncertain") return finish({ status: "envio_incerto", reason: UNCERTAIN_REASON, last_error: sent.error }, "failed");
  if (sent.reason === "transient" && opts.retry !== false) {
    const failed = (run.attempts ?? 0) + 1;
    const delay = retryDelayMinutes(failed);
    if (delay !== null) {
      return finish({ status: "agendado", claimed_at: null, due_at: new Date(Date.now() + delay * 60000).toISOString(), attempts: failed, last_error: sent.error }, "postponed");
    }
    return finish({ status: "falhou", reason: `Não foi possível enviar depois de ${failed} tentativas (erro temporário do canal): ${sent.error}`, attempts: failed, last_error: sent.error }, "failed");
  }
  return finish({ status: "falhou", reason: sent.error, last_error: sent.error }, "failed");
}

async function processOne(db: Db, run: Run): Promise<Outcome> {
  // Reivindicada de novo (a execução anterior travou) com um envio já iniciado e sem resultado registrado: a mensagem pode ter
  // saído. Nunca reenvia sozinho: fica em "envio incerto" para a equipe conferir na conversa.
  if (run.send_started_at) {
    await db.from("automation_runs").update({ status: "envio_incerto", reason: UNCERTAIN_RECLAIM_REASON, last_error: "execução interrompida durante o envio" }).eq("id", run.id);
    return "failed";
  }
  const { data: automation } = await db.from("automations").select("kind, active, steps, survey_id, trigger_event, archived_at, channels, stop_when").eq("id", run.automation_id).maybeSingle();
  if (!automation) {
    await db.from("automation_runs").update({ status: "falhou", reason: "Máquina não encontrada." }).eq("id", run.id);
    return "failed";
  }
  run.automation_kind = automation.kind;
  // Agenda como módulo comercial: com o módulo desligado (enforcement = on) a tarefa que depende dela não roda (nem a que já estava na fila).
  // Fica "cancelado" com o motivo, visível; o envio e a correção de status (falta) não acontecem. Em shadow só registra.
  if (automationNeedsAgenda({ kind: automation.kind, trigger_event: automation.trigger_event as string | null }, run)
    && !(await moduleAllowed(run.client_id, "agenda", `worker:${automation.kind}`))) {
    await db.from("automation_runs").update({ status: "cancelado", reason: MODULE_OFF_RUN_REASON }).eq("id", run.id);
    return "skipped";
  }
  // Máquinas como módulo (núcleo do piloto, 03/12/2026): desligado, nenhuma tarefa de máquina sai, nem a que já estava na fila.
  // Hoje vale na plataforma inteira (modules.ts, PLATFORM_OFF), sem consultar o banco. Ao religar, as canceladas não voltam sozinhas.
  // O encerramento por inatividade é parte das Conversas (decisão do dono, 03/12/2026): segue valendo e se liga em Configurações › Conversas.
  if (automation.kind !== CONVERSATION_KIND && !(await moduleAllowed(run.client_id, "maquinas", `worker:${automation.kind}`))) {
    await db.from("automation_runs").update({ status: "cancelado", reason: MODULE_OFF_RUN_REASON }).eq("id", run.id);
    return "skipped";
  }
  if (automation.kind === "personalizada") {
    return processCustom(db, run, { active: automation.active, steps: automation.steps, trigger_event: automation.trigger_event as string | null, archived_at: automation.archived_at as string | null, channels: automation.channels as string[] | null, stop_when: automation.stop_when as string[] | null });
  }
  if (automation.kind === "falta_deteccao") return processFaltaDeteccao(db, run);
  if (automation.kind === "ativos_sem_passagem") return processAusencia(db, run, { active: automation.active, steps: automation.steps });
  if (automation.kind === "encerramento") return processEncerramento(db, run, { active: automation.active, steps: automation.steps });
  if (automation.kind === "nps") return processNps(db, run, { active: automation.active, steps: automation.steps, survey_id: automation.survey_id as string | null });
  return processMessage(db, run, { kind: automation.kind, active: automation.active, steps: automation.steps, stop_when: automation.stop_when as string[] | null });
}

// Detecção automática de falta: tarefa de sistema (automations.kind='falta_deteccao', criada e mantida sozinha
// por trigger em appointments — nunca editável, sempre existe, independente de a empresa ter ligado alguma
// automação de reengajamento). Só corrige o status; nunca manda mensagem diretamente.
async function processFaltaDeteccao(db: Db, run: Run): Promise<Outcome> {
  if (!run.appointment_id) {
    await db.from("automation_runs").update({ status: "falhou", reason: "Tarefa de detecção sem agendamento vinculado." }).eq("id", run.id);
    return "failed";
  }
  const nowIso = new Date().toISOString();
  // UPDATE condicional: reconfere status e ends_at NA HORA (nunca confia só no due_at da tarefa — um reagendamento
  // pode ter adiado o horário depois que esta linha foi criada). 0 linhas afetadas = já virou outra coisa
  // (compareceu/cancelado manual, ou alguém já processou) ou ainda não venceu de verdade: não faz nada.
  const { data: updated } = await db.from("appointments").update({ status: "faltou" })
    .eq("client_id", run.client_id).eq("id", run.appointment_id).in("status", ["marcado", "confirmado"]).lte("ends_at", nowIso)
    .select("ends_at").maybeSingle();
  if (!updated) {
    await db.from("automation_runs").update({ status: "pulado", reason: "Já tinha um estado final, ou ainda não venceu de verdade." }).eq("id", run.id);
    return "skipped";
  }

  const stale = Date.now() - new Date(updated.ends_at).getTime() > REENGAGEMENT_WINDOW_MS;
  await db.from("automation_runs").update({ status: "concluido", reason: stale ? "Status corrigido para faltou; sem reengajamento (mais de 7 dias)." : null }).eq("id", run.id);
  if (stale) return "done";

  // Reengajamento é sempre opcional e nunca decide se marca falta — só se dispara DEPOIS que a falta já foi
  // corrigida de verdade, e só se a empresa tem uma automação kind='falta' ligada.
  const { data: reengagement } = await db.from("automations").select("id").eq("client_id", run.client_id).eq("kind", "falta").eq("active", true)
    .order("created_at").limit(1).maybeSingle();
  if (!reengagement) return "done";

  // A unique de automation_runs (automation_id, contact_id, appointment_id, step) garante que isto nunca duplica,
  // mesmo que esta detecção seja processada mais de uma vez por algum motivo (reivindicação recuperada etc.).
  await db.from("automation_runs").insert({
    client_id: run.client_id, automation_id: reengagement.id, contact_id: run.contact_id, appointment_id: run.appointment_id,
    step: 0, due_at: nowIso, status: "agendado",
  });
  return "done";
}

// Ativos sem passagem (EVO, H5 e H6): tarefa de sistema (kind='ativos_sem_passagem', uma por empresa com conector, desligada ao nascer). O conector cria uma execução por aluno ausente
// (src/lib/evo/ausencia-data.ts, uma por ausência, a data da última passagem é a chave); aqui a mensagem sai, depois de reconferir TUDO na hora: a máquina ainda está ligada, o aluno
// continua ativo e não passou na catraca depois, JÁ FEZ O PRIMEIRO CONTATO (escreveu uma vez para a academia: é o que vale como permissão), não pediu para sair, está no horário de
// funcionamento e fora do silêncio (senão adia) e o teto diário de 100 por dia não acabou (senão adia para o dia seguinte). A conversa é a de WhatsApp que ele já tem: a Naya não abre conversa nova.
// O modo teste vale como em qualquer envio proativo (deliverToChannel).
async function processAusencia(db: Db, run: Run, automation: { active: boolean; steps: unknown }): Promise<Outcome> {
  const skip = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "pulado", reason }).eq("id", run.id);
    return "skipped";
  };
  if (!automation.active) return skip(AUSENCIA_REASON.desligada);
  const text = ausenciaText(automation.steps);
  if (!text) return skip(AUSENCIA_REASON.semTexto);
  const lastAccess = lastAccessOfKey(run.event_key);
  if (!lastAccess) {
    await db.from("automation_runs").update({ status: "falhou", reason: "Execução sem a data da última passagem." }).eq("id", run.id);
    return "failed";
  }

  const [{ data: members }, { data: contact }, { data: client }, { data: settings }] = await Promise.all([
    db.from("evo_members").select("active, last_access_date").eq("client_id", run.client_id).eq("contact_id", run.contact_id),
    db.from("contacts").select("opted_out_at, first_contact_at").eq("id", run.contact_id).eq("client_id", run.client_id).maybeSingle(),
    db.from("clients").select("timezone").eq("id", run.client_id).maybeSingle(),
    db.from("client_settings").select("quiet_start, quiet_end, booking_days, booking_open, booking_close").eq("client_id", run.client_id).maybeSingle(),
  ]);
  const activeRows = (members ?? []).filter((m) => m.active === true);
  if (!activeRows.length) return skip(AUSENCIA_REASON.inativo);
  if (activeRows.some((m) => m.last_access_date && (m.last_access_date as string) > lastAccess)) return skip(AUSENCIA_REASON.passou);
  if (contact?.opted_out_at) return skip(AUSENCIA_REASON.optOut);
  if (!contact?.first_contact_at) return skip(AUSENCIA_REASON.semContato);

  const tz = client?.timezone ?? "America/Sao_Paulo";
  const now = new Date();
  const postponeTo = async (when: Date): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "agendado", claimed_at: null, due_at: when.toISOString() }).eq("id", run.id);
    return "postponed";
  };
  let business: BusinessHours | null = null;
  if (settings) {
    business = await loadBusinessHours(db, run.client_id, settings);
    const outOfHours = isQuietNow(now, tz, settings.quiet_start, settings.quiet_end) || !isBusinessOpen(now, tz, business);
    if (outOfHours) return postponeTo(nextAllowedSend(now, tz, { start: settings.quiet_start, end: settings.quiet_end }, business));
  }
  // Teto diário (C8): conta o que esta máquina já enviou hoje (no fuso da empresa).
  const { count: sentToday } = await db.from("automation_runs").select("id", { count: "exact", head: true }).eq("automation_id", run.automation_id).eq("status", "enviado").gte("sent_at", dayStart(now, 0, tz).toISOString());
  if ((sentToday ?? 0) >= AUSENCIA.dailyCap) {
    const tomorrow = dayStart(now, 1, tz);
    return postponeTo(settings && business ? nextAllowedSend(tomorrow, tz, { start: settings.quiet_start, end: settings.quiet_end }, business) : new Date(tomorrow.getTime() + 9 * 3600000));
  }

  const conv = await findWhatsAppConversation(db, run.client_id, run.contact_id);
  if (!conv) return skip(AUSENCIA_REASON.semConversa);
  const vars = { ...((await contactVars(run.client_id, [run.contact_id])).get(run.contact_id) ?? {}), dias: String(daysBetween(lastAccess, new Date().toLocaleDateString("en-CA", { timeZone: tz }))) };
  const message = renderTemplate(text, vars);
  if (hasUnfilledVariable(message)) return skip("A mensagem tem uma informação que este aluno não tem.");

  const out = await sendFromRun(db, run, conv.id, { text: message }, { author: "sistema" });
  if (!out.sent) return out.outcome;
  const sentAt = new Date().toISOString();
  await db.from("conversations").update({ last_message_at: sentAt }).eq("id", conv.id);
  await db.from("automation_runs").update({ status: "enviado", sent_at: sentAt }).eq("id", run.id);
  return "sent";
}

// Encerramento automático de conversa por inatividade: tarefa de sistema (kind='encerramento', criada e mantida
// por triggers em messages/conversations — nunca editável, active=false por padrão). Duas fases na mesma
// automação: step 0 manda o aviso de cortesia, step 1 (criado só depois do aviso ser enviado com sucesso) fecha
// a conversa sem mandar mensagem nenhuma. Nunca atua em conversa com status != 'ia' (equipe atendendo, ou já
// encerrada) — sempre reconferido na hora, nunca só pelo due_at ou pelo status de quando a tarefa foi criada.
async function processEncerramento(db: Db, run: Run, automation: { active: boolean; steps: unknown }): Promise<Outcome> {
  if (!run.conversation_id) {
    await db.from("automation_runs").update({ status: "falhou", reason: "Tarefa de encerramento sem conversa vinculada." }).eq("id", run.id);
    return "failed";
  }
  if (!automation.active) {
    await db.from("automation_runs").update({ status: "pulado", reason: "Máquina desligada." }).eq("id", run.id);
    return "skipped";
  }
  return run.step === 0 ? processEncerramentoAviso(db, run, automation.steps) : processEncerramentoFechar(db, run);
}

async function processEncerramentoAviso(db: Db, run: Run, steps: unknown): Promise<Outcome> {
  const skip = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "pulado", reason }).eq("id", run.id);
    return "skipped";
  };

  const step = (steps as Step[] | null)?.[0];
  if (!step?.text) return skip("Sem texto definido para o aviso.");

  const { data: conv } = await db.from("conversations").select("id, status").eq("id", run.conversation_id!).eq("client_id", run.client_id).maybeSingle();
  if (!conv || conv.status !== "ia") return skip("Conversa não está mais com a IA.");

  // Nunca confia só no due_at: reconfere ao vivo se o cliente respondeu dentro da janela de inatividade antes
  // deste processamento acontecer (corrida entre a reivindicação da tarefa e uma mensagem nova chegando).
  const { data: lastIn } = await db.from("messages").select("created_at").eq("conversation_id", run.conversation_id!).eq("direction", "in")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (lastIn && Date.now() - new Date(lastIn.created_at).getTime() < ENCERRAMENTO_AVISO_WINDOW_MS) {
    return skip("Cliente respondeu antes do processamento.");
  }

  const [{ data: contact }, { data: client }, { data: settings }] = await Promise.all([
    db.from("contacts").select("opted_out_at").eq("id", run.contact_id).maybeSingle(),
    db.from("clients").select("timezone").eq("id", run.client_id).maybeSingle(),
    db.from("client_settings").select("quiet_start, quiet_end, booking_days, booking_open, booking_close").eq("client_id", run.client_id).maybeSingle(),
  ]);
  if (contact?.opted_out_at) return skip("Contato optou por sair.");

  // Respeita as duas camadas de horário (igual lembrete/confirmacao) — mas por decisão explícita, vencer fora do
  // horário permitido ADIA o aviso, nunca pula: o relógio de inatividade continua contando em tempo real.
  if (client && settings) {
    const business: BusinessHours = await loadBusinessHours(db, run.client_id, settings);
    const outOfHours = isQuietNow(new Date(), client.timezone, settings.quiet_start, settings.quiet_end) || !isBusinessOpen(new Date(), client.timezone, business);
    if (outOfHours) {
      const due_at = nextAllowedSend(new Date(), client.timezone, { start: settings.quiet_start, end: settings.quiet_end }, business).toISOString();
      await db.from("automation_runs").update({ status: "agendado", claimed_at: null, due_at }).eq("id", run.id);
      return "postponed";
    }
  }

  const vars = (await contactVars(run.client_id, [run.contact_id])).get(run.contact_id) ?? {};
  const out = await sendFromRun(db, run, conv.id, { text: renderTemplate(step.text, vars) }, { author: "sistema" });
  if (!out.sent) return out.outcome;

  const sentAt = new Date().toISOString();
  await db.from("conversations").update({ last_message_at: sentAt }).eq("id", conv.id);
  await db.from("automation_runs").update({ status: "enviado", sent_at: sentAt }).eq("id", run.id);

  // Encadeia o step 1 (fechar) só depois do aviso ter sido enviado com sucesso — mesmo padrão do reengajamento de
  // falta (cria a próxima tarefa depois que a anterior já teve efeito real). A unique parcial por (automation_id,
  // conversation_id, step) garante que isto nunca duplica, mesmo em reprocessamento de uma reivindicação travada.
  await db.from("automation_runs").insert({
    client_id: run.client_id, automation_id: run.automation_id, conversation_id: run.conversation_id, contact_id: run.contact_id,
    appointment_id: null, step: 1, due_at: new Date(Date.now() + ENCERRAMENTO_FECHAR_DELAY_MS).toISOString(), status: "agendado",
  });
  return "sent";
}

async function processEncerramentoFechar(db: Db, run: Run): Promise<Outcome> {
  const skip = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "pulado", reason }).eq("id", run.id);
    return "skipped";
  };

  const { data: aviso } = await db.from("automation_runs").select("sent_at").eq("client_id", run.client_id).eq("automation_id", run.automation_id)
    .eq("conversation_id", run.conversation_id!).eq("step", 0).maybeSingle();
  // Referência: o que for mais recente entre o aviso e a criação desta tarefa. No fluxo normal o Step 1 nasce logo depois do
  // aviso (dá no mesmo); ao devolver para a IA uma conversa parada há mais de 24 h o Step 1 nasce sem aviso novo, e um aviso
  // antigo (de semanas atrás) não pode impedir o fechamento.
  const sentAt = aviso?.sent_at && new Date(aviso.sent_at) > new Date(run.created_at) ? aviso.sent_at : run.created_at;

  const { data: repliedAfterAviso } = await db.from("messages").select("id").eq("conversation_id", run.conversation_id!).eq("direction", "in")
    .gt("created_at", sentAt).limit(1).maybeSingle();
  if (repliedAfterAviso) return skip("Cliente respondeu depois do aviso.");

  // Fecha de forma atômica (status='ia' na própria condição do UPDATE): nunca confia no status de quando a tarefa
  // foi criada — a conversa pode ter virado 'humano' entre a reivindicação e este instante.
  const { data: closed } = await db.from("conversations").update({ status: "encerrada", close_reason: null, closed_by_name: "Naya" })
    .eq("id", run.conversation_id!).eq("client_id", run.client_id).eq("status", "ia").select("id").maybeSingle();
  if (!closed) return skip("Conversa não está mais com a IA.");

  await db.from("automation_runs").update({ status: "concluido" }).eq("id", run.id);
  return "done";
}

// NPS automático pós-encerramento: tarefa de sistema (kind='nps', criada por triggers em conversations/appointments
// — nunca editável, active=false por padrão). Uma única fase: cria (ou reaproveita) o convite em nps_invites e
// manda o link pelo canal da própria conversa encerrada. Reaproveita nps_invites e o critério de createNpsInvite
// (agendamento 'compareceu' mais recente, pra professional_id) — nunca chama a action em si, que depende de sessão.
async function processNps(db: Db, run: Run, automation: { active: boolean; steps: unknown; survey_id: string | null }): Promise<Outcome> {
  const skip = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "pulado", reason }).eq("id", run.id);
    return "skipped";
  };
  const fail = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "falhou", reason }).eq("id", run.id);
    return "failed";
  };

  if (!run.conversation_id) return fail("Tarefa de NPS sem conversa vinculada.");
  if (!automation.active) return skip("Máquina desligada.");
  const step = (automation.steps as Step[] | null)?.[0];
  if (!step?.text) return skip("Sem texto definido para a pesquisa.");
  // Defesa extra: texto salvo antes da regra (ou por importação) sem {link} nunca sai sem o link da pesquisa.
  const messageText = ensureNpsLink("nps", step.text).text;

  const { data: contact } = await db.from("contacts").select("opted_out_at").eq("id", run.contact_id).maybeSingle();
  if (contact?.opted_out_at) return skip("Contato optou por sair.");

  // Limite de 1 pesquisa por contato a cada 30 dias, reconferido NA HORA do processamento (nunca só na criação da
  // tarefa) — cobre tanto convites automáticos quanto manuais (createNpsInvite), e cobre o caso de duas conversas
  // do mesmo contato se encerrando perto uma da outra: a primeira a processar manda; a segunda encontra o convite
  // que a primeira acabou de criar e pula, sem gerar outro nem dar erro.
  // Qualquer convite de pesquisa (NPS ou personalizada, manual ou automático) conta para a janela.
  try {
    if (await isInsideInviteWindow(db, run.client_id, run.contact_id)) return skip("Contato já recebeu uma pesquisa de satisfação nos últimos 30 dias.");
  } catch (e) {
    return fail(e instanceof Error ? e.message.slice(0, 200) : "Falha ao conferir o intervalo de convites.");
  }

  // Pesquisa personalizada escolhida na automação (em vez do NPS Padrão): precisa estar ativa, e o contato não pode
  // ter convite dela nos últimos 30 dias (automático, de campanha ou manual).
  let survey: { id: string; name: string } | null = null;
  if (automation.survey_id) {
    const { data: s } = await db.from("surveys").select("id, name, status, expires_at, max_responses").eq("id", automation.survey_id).eq("client_id", run.client_id).maybeSingle();
    const { count: responses } = s ? await db.from("survey_responses").select("*", { count: "exact", head: true }).eq("survey_id", s.id) : { count: 0 };
    const gate = automationSurveyGate(s, responses ?? 0);
    if (!gate.ok) return skip(gate.reason);
    survey = { id: s!.id, name: s!.name };
  }

  const [{ data: client }, { data: settings }] = await Promise.all([
    db.from("clients").select("timezone").eq("id", run.client_id).maybeSingle(),
    db.from("client_settings").select("quiet_start, quiet_end, booking_days, booking_open, booking_close").eq("client_id", run.client_id).maybeSingle(),
  ]);
  if (client && settings) {
    const business: BusinessHours = await loadBusinessHours(db, run.client_id, settings);
    const outOfHours = isQuietNow(new Date(), client.timezone, settings.quiet_start, settings.quiet_end) || !isBusinessOpen(new Date(), client.timezone, business);
    if (outOfHours) {
      const due_at = nextAllowedSend(new Date(), client.timezone, { start: settings.quiet_start, end: settings.quiet_end }, business).toISOString();
      await db.from("automation_runs").update({ status: "agendado", claimed_at: null, due_at }).eq("id", run.id);
      return "postponed";
    }
  }

  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  if (survey) {
    const { data: conv } = await db.from("conversations").select("channels:channels!conversations_channel_id_fkey(kind)").eq("id", run.conversation_id).eq("client_id", run.client_id).maybeSingle();
    const { data: invite, error: inviteError } = await db.from("survey_invites").insert({
      survey_id: survey.id, client_id: run.client_id, contact_id: run.contact_id, channel: (conv?.channels as unknown as { kind: string } | null)?.kind ?? null, created_by_name: "Naya",
    }).select("token").maybeSingle();
    if (inviteError) return fail("Não foi possível criar o convite da pesquisa.");
    // Sem erro e sem linha: o banco descartou o convite por causa da janela de 30 dias (corrida com outro envio).
    if (!invite) return skip("Contato já recebeu uma pesquisa de satisfação nos últimos 30 dias.");
    const surveyVars = { ...((await contactVars(run.client_id, [run.contact_id])).get(run.contact_id) ?? {}), link: `${site}/p/${invite.token}` };
    const surveySent = await sendFromRun(db, run, run.conversation_id, { text: renderTemplate(messageText, surveyVars) }, { author: "sistema" }, { retry: false });
    if (!surveySent.sent) return surveySent.outcome;
    await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", run.conversation_id);
    await db.from("automation_runs").update({ status: "enviado", sent_at: new Date().toISOString() }).eq("id", run.id);
    return "sent";
  }

  // Reaproveita um convite já existente pra ESTA conversa (criado por esta mesma tarefa num reprocessamento
  // anterior que mandou mas falhou depois de criar o convite, ou até um convite manual já existente) — nunca cria
  // um token novo à toa. Só cria quando realmente não existe nenhum ainda.
  const { data: existing } = await db.from("nps_invites").select("token").eq("client_id", run.client_id).eq("conversation_id", run.conversation_id)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  let token = existing?.token as string | undefined;
  if (!token) {
    const [{ data: appt }, { data: conv }] = await Promise.all([
      db.from("appointments").select("id, professional_id").eq("client_id", run.client_id).eq("contact_id", run.contact_id)
        .eq("status", "compareceu").order("starts_at", { ascending: false }).limit(1).maybeSingle(),
      db.from("conversations").select("channels:channels!conversations_channel_id_fkey(kind)").eq("id", run.conversation_id).eq("client_id", run.client_id).maybeSingle(),
    ]);
    const { data: inserted, error } = await db.from("nps_invites").insert({
      client_id: run.client_id, contact_id: run.contact_id, appointment_id: appt?.id ?? null, professional_id: appt?.professional_id ?? null,
      conversation_id: run.conversation_id, channel: (conv?.channels as unknown as { kind: string } | null)?.kind ?? null, created_by_name: "Naya",
    }).select("token").maybeSingle();
    if (error) return fail("Não foi possível criar o convite da pesquisa.");
    if (!inserted) return skip("Contato já recebeu uma pesquisa de satisfação nos últimos 30 dias.");
    token = inserted.token as string;
  }

  const vars = { ...((await contactVars(run.client_id, [run.contact_id])).get(run.contact_id) ?? {}), link: `${site}/pesquisa/${token}` };
  const sent = await sendFromRun(db, run, run.conversation_id, { text: renderTemplate(messageText, vars) }, { author: "sistema" }, { retry: false });
  if (!sent.sent) return sent.outcome;

  await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", run.conversation_id);
  await db.from("automation_runs").update({ status: "enviado", sent_at: new Date().toISOString() }).eq("id", run.id);
  return "sent";
}

// "Parar quando" (respondeu em QUALQUER canal / agendou depois do evento), reconferido NA HORA do envio por todas as máquinas que
// usam stop_when (personalizadas e follow-up). null = pode seguir. Se não der para ler, NUNCA envia: a execução volta para a fila
// com tentativas limitadas (mesmo teto do erro temporário de envio) e, esgotadas, termina como falhou, sem enviar.
async function stopGate(
  db: Db, run: Run, stopWhen: string[] | null, trigger: MachineTrigger, skip: (reason: string) => Promise<Outcome>,
): Promise<Outcome | null> {
  const stopped = await machineStopSkip(db, run, stopWhen, trigger);
  if (stopped.kind === "go") return null;
  if (stopped.kind === "stop") return skip(stopped.reason);
  const failed = (run.attempts ?? 0) + 1;
  const delay = retryDelayMinutes(failed);
  if (delay !== null) {
    await db.from("automation_runs").update({ status: "agendado", claimed_at: null, due_at: new Date(Date.now() + delay * 60000).toISOString(), attempts: failed, last_error: stopped.error }).eq("id", run.id);
    return "postponed";
  }
  await db.from("automation_runs").update({ status: "falhou", reason: STOP_UNREADABLE_REASON, attempts: failed, last_error: stopped.error }).eq("id", run.id);
  return "failed";
}

// Dados do PRÓPRIO agendamento da execução (não o "próximo" do contato, que pode ser outro): serviço, profissional, data e hora no fuso da empresa. Data inválida: não mexe nas variáveis.
type ApptForVars = { starts_at: string; offerings?: unknown; professionals?: unknown };
function appointmentVars(appt: ApptForVars, timezone: string): Record<string, string> {
  const when = new Date(appt.starts_at);
  if (Number.isNaN(when.getTime())) return {};
  return {
    servico: (appt.offerings as { name: string } | null)?.name ?? "seu atendimento",
    profissional: (appt.professionals as { name: string } | null)?.name ?? "nossa equipe",
    data: when.toLocaleDateString("pt-BR", { timeZone: timezone, day: "2-digit", month: "2-digit" }),
    hora: when.toLocaleTimeString("pt-BR", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }),
  };
}

async function processMessage(db: Db, run: Run, automation: { kind: string; active: boolean; steps: unknown; stop_when?: string[] | null }): Promise<Outcome> {
  const skip = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "pulado", reason }).eq("id", run.id);
    return "skipped";
  };
  const fail = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "falhou", reason }).eq("id", run.id);
    return "failed";
  };

  if (!automation.active) return skip("Máquina desligada.");
  const step = (automation.steps as Step[] | null)?.[run.step];
  // Confirmação sem texto (ou ainda com o texto automático antigo, nunca personalizado) usa o texto padrão com as opções numeradas.
  if (!step?.text && automation.kind !== "confirmacao") return skip("Sem texto definido para este passo.");

  // Follow-up de contato sem agendamento: parar quando o contato responde (qualquer canal) ou agenda, na hora do envio.
  if (automation.kind === FOLLOW_UP_KIND) {
    const stopOutcome = await stopGate(db, run, automation.stop_when ?? null, "conversa_encerrada", skip);
    if (stopOutcome) return stopOutcome;
  }

  // Lembrete (e confirmação): o agendamento precisa continuar marcado/confirmado NA HORA do envio — nunca basta
  // ele ter estado válido quando a tarefa foi criada. Cobre cancelamento, comparecimento, falta e "não existe
  // mais" com uma única checagem, reconferida a cada execução (nunca confia só no due_at).
  //
  // Também reconfere o HORÁRIO real do agendamento, não só o status: se o motor ficar atrasado o suficiente
  // (cron fora do ar, ou backlog por volume), devido_at vencido não significa due_at ainda fazer sentido — mandar
  // "lembrete, seu horário é daqui a 1h" quando o horário já começou (ou já passou) é pior do que não mandar.
  let runAppt: ApptForVars | null = null;
  if (NEEDS_VALID_APPOINTMENT.has(automation.kind)) {
    if (!run.appointment_id) return fail("Tarefa sem agendamento vinculado.");
    const { data: appt } = await db.from("appointments")
      .select("id, starts_at, offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name)")
      .eq("id", run.appointment_id).eq("client_id", run.client_id).in("status", ["marcado", "confirmado"]).maybeSingle();
    if (!appt) return skip("Agendamento não existe mais, ou não está mais marcado/confirmado.");
    if (new Date(appt.starts_at).getTime() <= Date.now()) return skip("Agendamento já começou ou passou: fora de contexto pra lembrar/confirmar.");
    runAppt = appt;
  }

  const [{ data: contact }, { data: client }, { data: settings }] = await Promise.all([
    db.from("contacts").select("opted_out_at").eq("id", run.contact_id).maybeSingle(),
    db.from("clients").select("timezone").eq("id", run.client_id).maybeSingle(),
    db.from("client_settings").select("quiet_start, quiet_end, booking_days, booking_open, booking_close").eq("client_id", run.client_id).maybeSingle(),
  ]);
  if (contact?.opted_out_at) return skip("Contato optou por sair.");

  // Duas camadas: horário de funcionamento (só pras automações presas a um agendamento específico — não faz
  // sentido pra NPS, por exemplo) e o silêncio global, que sempre vale e sempre vence em caso de conflito (a
  // condição do loop em nextAllowedSend exige as duas ao mesmo tempo, nunca manda fora do silêncio só porque
  // está dentro do expediente).
  if (client && settings) {
    const business: BusinessHours | null = NEEDS_VALID_APPOINTMENT.has(automation.kind)
      ? await loadBusinessHours(db, run.client_id, settings) : null;
    const outOfHours = isQuietNow(new Date(), client.timezone, settings.quiet_start, settings.quiet_end)
      || (business !== null && !isBusinessOpen(new Date(), client.timezone, business));
    if (outOfHours) {
      const next = nextAllowedSend(new Date(), client.timezone, { start: settings.quiet_start, end: settings.quiet_end }, business);
      // Lembrete: adiar só se o próximo horário permitido ainda for ANTES do início do agendamento. Senão ele chegaria
      // depois do horário marcado (e seria pulado de qualquer forma): registra já, com o motivo, em vez de adiar à toa.
      if (automation.kind === "lembrete" && runAppt && next.getTime() >= new Date(runAppt.starts_at).getTime()) {
        return skip("Sem horário permitido antes do início do agendamento (silêncio ou fora do expediente): lembrete não enviado.");
      }
      await db.from("automation_runs").update({ status: "agendado", claimed_at: null, due_at: next.toISOString() }).eq("id", run.id);
      return "postponed";
    }
  }

  // A conversa mais recente do contato diz por qual canal mandar (mesmo critério de createNpsInvite).
  const conv = await latestDeliverableConversation(db, run.client_id, run.contact_id);
  if (!conv) return fail("Contato sem conversa em nenhum canal.");

  // Cliente já respondeu depois que a tarefa foi criada: a mensagem agendada ficou obsoleta.
  // EXCEÇÃO: o lembrete. Ele avisa de um horário que continua valendo (a validade do agendamento já foi conferida acima)
  // e não espera resposta; "Confirmo" ao pedido de confirmação 24h antes, ou qualquer outra mensagem do cliente, não o torna obsoleto.
  if (automation.kind !== "lembrete") {
    const { data: replied } = await db.from("messages").select("id").eq("conversation_id", conv.id).eq("direction", "in")
      .gt("created_at", run.created_at).limit(1).maybeSingle();
    if (replied) return skip("Cliente já respondeu desde que a tarefa foi criada.");
  }

  // WhatsApp oficial: texto livre só até 24h depois da última mensagem do cliente (lembrete e confirmação também).
  // Fora disso a Meta recusaria: nem chama o canal. O Telegram e o gateway não têm essa janela.
  if (conv.kind === "whatsapp" && (await whatsappWindowClosed(db, conv.id))) return markOutsideWindow(db, run);

  // Follow-up: teto diário por contato (todas as mensagens de máquinas que já saíram hoje, no fuso da empresa).
  if (automation.kind === FOLLOW_UP_KIND) {
    const { count: sentToday } = await db.from("automation_runs").select("id", { count: "exact", head: true })
      .eq("client_id", run.client_id).eq("contact_id", run.contact_id).eq("status", "enviado")
      .gte("sent_at", dayStart(new Date(), 0, client?.timezone ?? "America/Sao_Paulo").toISOString());
    if (dailyCapReached(sentToday ?? 0)) return skip("Limite diário de mensagens para este cliente atingido.");
  }

  const vars = { ...((await contactVars(run.client_id, [run.contact_id])).get(run.contact_id) ?? {}) };
  // Confirmação: serviço, data e hora são os do agendamento DESTA execução (as opções 1/2/3 do cliente agem sobre ele), não os do "próximo" agendamento do contato.
  if (automation.kind === "confirmacao" && runAppt) Object.assign(vars, appointmentVars(runAppt, client?.timezone ?? "America/Sao_Paulo"));
  // "record": o agendador é quem grava a própria mensagem em "messages" (deliverToChannel não grava sozinho, pra
  // não duplicar com quem já grava na mão, como a resposta manual da equipe). Confirmação leva um payload que o
  // core.ts usa pra reconhecer a próxima resposta do cliente como resposta a ESTE agendamento específico; o
  // lembrete não precisa de payload nenhum (não espera resposta), só precisa aparecer no histórico.
  const messageText = renderTemplate(automation.kind === "confirmacao" ? resolveConfirmacaoText(step?.text) : (step?.text ?? ""), vars);
  // numbered: só quando a mensagem enviada realmente mostra as opções 1, 2 e 3; sem isso, "1", "2" e "3" do cliente nunca são lidos como resposta a ela.
  const payload = automation.kind === "confirmacao" ? { confirmacao: { appointmentId: run.appointment_id, ...(hasNumberedOptions(messageText) ? { numbered: true } : {}) } } : null;
  if (automation.kind === FOLLOW_UP_KIND && hasUnfilledVariable(messageText)) return skip("A mensagem usa uma informação que não existe para este follow-up.");
  // Só a Confirmação 24h e o Lembrete 1h (agendamento já conferido acima como marcado/confirmado) podem pedir a exceção controlada do modo teste (TEST_MODE_DIRECT_CLIENT_IDS).
  const transactional = automation.kind === "confirmacao" || automation.kind === "lembrete";
  const out = await sendFromRun(db, run, conv.id, { text: messageText }, { author: "sistema", payload }, { transactional });
  if (!out.sent) return out.outcome;

  await db.from("conversations").update({ last_message_at: new Date().toISOString() }).eq("id", conv.id);
  // Auditoria: provider_id liga a execução à mensagem (messages.external_id). conversation_id NÃO é gravado aqui: nas máquinas presas a um
  // agendamento ele tiraria a execução do índice único por agendamento e a colocaria no índice único por conversa, onde dois agendamentos do mesmo contato colidem.
  await db.from("automation_runs").update({ status: "enviado", sent_at: new Date().toISOString(), provider_id: out.externalId }).eq("id", run.id);
  return "sent";
}

// Máquina criada pelo usuário (kind='personalizada'). O banco criou uma execução por passo × canal (mesmo due_at); cada
// uma é processada de forma independente, então a falha de um canal nunca afeta o outro. Tudo é reconferido NA HORA do
// envio (máquina ligada e não arquivada, gatilho ainda válido, descadastro, silêncio, teto diário, alcance no canal).
// "pulado" = regra ou cliente inalcançável; "falhou" = erro de envio ou limite do canal (o motivo vai no histórico).
async function processCustom(
  db: Db, run: Run,
  automation: { active: boolean; steps: unknown; trigger_event: string | null; archived_at: string | null; channels: string[] | null; stop_when?: string[] | null },
): Promise<Outcome> {
  const skip = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "pulado", reason }).eq("id", run.id);
    return "skipped";
  };
  const fail = async (reason: string): Promise<Outcome> => {
    await db.from("automation_runs").update({ status: "falhou", reason }).eq("id", run.id);
    return "failed";
  };

  if (automation.archived_at) return skip("Máquina arquivada.");
  if (!automation.active) return skip("Máquina desligada.");
  const channel = run.channel;
  if (!channel || !automation.channels?.includes(channel)) return skip("Este canal foi retirado da máquina.");
  const label = CHANNEL_LABEL[channel] ?? channel;
  const step = (automation.steps as { text?: string; channels?: string[] }[] | null)?.[run.step];
  if (!step?.text) return skip("Sem texto definido para este passo.");
  // Passo com canais próprios (UX de Máquinas): só sai pelos que ele escolheu. Passo sem "channels" = todos os da máquina.
  if (Array.isArray(step.channels) && !step.channels.includes(channel)) return skip("Este canal foi retirado deste passo.");
  if (!automation.trigger_event || !isMachineTrigger(automation.trigger_event)) return fail("Gatilho desconhecido.");
  const trigger = automation.trigger_event;

  // Gatilho ainda vale? (agendamento mudou de situação, conversa reaberta...)
  let appt: { starts_at: string; status: string; offerings: unknown; professionals: unknown } | null = null;
  let convStatus: string | null = null;
  if (run.appointment_id) {
    const { data } = await db.from("appointments")
      .select("starts_at, status, offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name)")
      .eq("id", run.appointment_id).eq("client_id", run.client_id).maybeSingle();
    appt = data;
  }
  if (run.conversation_id) {
    const { data } = await db.from("conversations").select("status").eq("id", run.conversation_id).eq("client_id", run.client_id).maybeSingle();
    convStatus = data?.status ?? null;
  }
  const stale = triggerStillHolds(trigger, { appointmentStatus: appt?.status, appointmentStartsAt: appt?.starts_at, conversationStatus: convStatus }, new Date());
  if (stale) return skip(stale);
  // "Parar quando": respondeu / agendou depois do evento (qualquer canal). Reconferido aqui, na hora do envio.
  const stopOutcome = await stopGate(db, run, automation.stop_when ?? null, trigger, skip);
  if (stopOutcome) return stopOutcome;

  const [{ data: contact }, { data: client }, { data: settings }] = await Promise.all([
    db.from("contacts").select("opted_out_at").eq("id", run.contact_id).eq("client_id", run.client_id).maybeSingle(),
    db.from("clients").select("timezone").eq("id", run.client_id).maybeSingle(),
    db.from("client_settings").select("quiet_start, quiet_end").eq("client_id", run.client_id).maybeSingle(),
  ]);
  if (!contact) return skip("Contato não encontrado.");
  if (contact.opted_out_at) return skip("Contato optou por sair.");
  const timezone = client?.timezone ?? "America/Sao_Paulo";

  // Silêncio global: adia (nunca pula) para o próximo horário permitido.
  if (settings && isQuietNow(new Date(), timezone, settings.quiet_start, settings.quiet_end)) {
    const due_at = nextAllowedSend(new Date(), timezone, { start: settings.quiet_start, end: settings.quiet_end }, null).toISOString();
    await db.from("automation_runs").update({ status: "agendado", claimed_at: null, due_at }).eq("id", run.id);
    return "postponed";
  }

  // Alcance no canal: o cliente precisa ter conta e conversa naquele canal (a Naya não cria conversa por conta própria).
  // F52: "whatsapp" alcança o oficial e o por QR Code; vale a conversa mais recente do cliente, e a regra do canal DELA (a janela de 24h só no oficial).
  // Nunca desvia: se a conversa mais recente é do oficial e a janela fechou, a mensagem NÃO vai pelo QR (o QR não substitui o oficial).
  const kinds = machineChannelKinds(channel);
  const { data: ident } = await db.from("contact_identities").select("id").eq("client_id", run.client_id).eq("contact_id", run.contact_id).in("channel_kind", kinds).limit(1).maybeSingle();
  if (!ident) return skip(`Cliente sem conta no ${label}.`);
  const { data: conv } = await db.from("conversations")
    .select("id, channels:channels!conversations_channel_id_fkey!inner(kind, settings)")
    .eq("client_id", run.client_id).eq("contact_id", run.contact_id).in("channels.kind", kinds)
    .order("last_message_at", { ascending: false }).limit(1).maybeSingle();
  if (!conv) return skip(`Cliente ainda não conversou pelo ${label}.`);
  const convChannel = conv.channels as unknown as { kind: string; settings: unknown } | null;
  if (isEnsaioChannel(convChannel?.settings)) return skip("A conversa mais recente do cliente é do WhatsApp de ensaio, que não envia mensagens automáticas.");
  const convKind = convChannel?.kind ?? channel;

  // Teto diário por contato e canal, no fuso da empresa (conta o que as máquinas já enviaram hoje).
  const { count: sentToday } = await db.from("automation_runs").select("id", { count: "exact", head: true })
    .eq("client_id", run.client_id).eq("contact_id", run.contact_id).eq("channel", channel).eq("status", "enviado")
    .gte("sent_at", dayStart(new Date(), 0, timezone).toISOString());
  if (dailyCapReached(sentToday ?? 0)) return skip(`Limite diário de mensagens para este cliente no ${label} atingido.`);

  // WhatsApp: texto livre só dentro de 24h da última mensagem do cliente (modelo aprovado da Meta é etapa própria).
  if (convKind === "whatsapp" && (await whatsappWindowClosed(db, conv.id))) return markOutsideWindow(db, run);

  // Dados do cliente; nas máquinas de agendamento, os do atendimento que disparou (não o "próximo" do cliente).
  const vars = { ...((await contactVars(run.client_id, [run.contact_id])).get(run.contact_id) ?? {}) };
  if (appt) Object.assign(vars, appointmentVars(appt, timezone));
  const text = renderTemplate(step.text, vars);
  if (hasUnfilledVariable(text)) return skip("A mensagem usa uma informação que não existe para este gatilho.");

  const out = await sendFromRun(db, run, conv.id, { text }, { author: "sistema" });
  if (!out.sent) return out.outcome;

  const sentAt = new Date().toISOString();
  await db.from("conversations").update({ last_message_at: sentAt }).eq("id", conv.id);
  // Máquina personalizada tem event_key: fica fora dos índices únicos por agendamento e por conversa, então conversation_id pode ser gravado.
  // Só quando a execução ainda não tem conversa: a do gatilho (quando existe) não é sobrescrita.
  await db.from("automation_runs").update({ status: "enviado", sent_at: sentAt, provider_id: out.externalId, ...(run.conversation_id ? {} : { conversation_id: conv.id }) }).eq("id", run.id);
  return "sent";
}
