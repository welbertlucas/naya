import "server-only";
import { getBrand } from "@/lib/brand-kit-data";
import { isQuietNow, nextAllowedSend } from "@/lib/core-rules";
import { sendEmail, type EmailResult } from "@/lib/email";
import {
  EMAIL_LIMITS, type AudienceEstimate, type ContactMail, type Schedule,
  buildMarketingEmail, dailyCapReached, emailLogoFor, type LogoTone, emailIneligibleReason, estimateAudience, formatFrom, frequencyBlock, hasUnfilledVariable,
  isSchedule, machineAudience, nextRunAfter, parseAllowedDomains, renderEmailText, senderAddressProblem, sharedDomains, type SenderPolicy,
} from "@/lib/email-marketing-rules";
import { unsubscribeOneClickUrl, unsubscribeUrl } from "@/lib/email-unsubscribe";
import { machineStopSkip, STOP_UNREADABLE_REASON } from "@/lib/machine-stop";
import { quotaRetryAt } from "@/lib/email-quota-rules";
import { dailyCapReached as machineDailyCapReached, isMachineTrigger, MAX_SEND_ATTEMPTS, triggerStillHolds } from "@/lib/maquinas-rules";
import { linkSigningSecret } from "@/lib/link-secret";
import { dayStart } from "@/lib/period";
import { resolveAudienceWith } from "@/lib/audience-resolve";
import type { Audience } from "@/lib/campaign-audience";
import { listRows, countList } from "@/lib/radar";
import { createAdminClient } from "@/lib/supabase/admin";
import { contactVars } from "@/lib/templates";

// E-mail Marketing (C.2). Não é um sistema de campanhas à parte: cada máquina é uma linha de "automations"
// (kind = 'email_marketing') e cada contato de cada rodada é uma linha de "automation_runs" (channel = 'email',
// event_key = id da execução). Este arquivo faz três coisas: (1) resolver o público e estimá-lo; (2) abrir uma
// execução quando chega a hora (cria uma linha por contato: na fila ou já pulada com o motivo); (3) enviar a fila,
// reconferindo TUDO na hora de cada envio (a prévia nunca é confiada).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export type AdminDb = ReturnType<typeof createAdminClient>;

export const allowedFromDomains = () => parseAllowedDomains(process.env.EMAIL_ALLOWED_FROM_DOMAINS);
export function senderPolicy(): SenderPolicy {
  const allowed = allowedFromDomains();
  return { allowed, shared: sharedDomains(allowed, parseAllowedDomains(process.env.EMAIL_SHARED_DOMAIN)) };
}

export type SenderRow = { from_name: string | null; from_address: string | null; reply_to: string | null; logo_tone: LogoTone };
export async function getSender(db: Db, clientId: string): Promise<SenderRow | null> {
  const { data } = await db.from("client_email_settings").select("from_name, from_address, reply_to, logo_tone").eq("client_id", clientId).maybeSingle();
  return data ?? null;
}
// Serviço de e-mail ligado? Só com TUDO configurado: chave do Resend, domínios autorizados, domínio compartilhado (que
// precisa estar na lista), segredo dos links de descadastro e endereço do site. Sem isso o E-mail Marketing fica desligado
// (não liga, não abre rodada, não envia), mas templates e máquinas continuam podendo ser criados e editados.
export const EMAIL_SERVICE_OFF = "Serviço de e-mail ainda não ligado. Você já pode criar templates e montar máquinas; o envio libera quando a Naya concluir a configuração do e-mail.";
export function emailServiceProblem(policy: SenderPolicy = senderPolicy()): string | null {
  const ready = !!process.env.RESEND_API_KEY && policy.allowed.length > 0 && parseAllowedDomains(process.env.EMAIL_SHARED_DOMAIN).length > 0
    && policy.shared.length > 0 && !!linkSigningSecret() && !!process.env.NEXT_PUBLIC_SITE_URL;
  return ready ? null : EMAIL_SERVICE_OFF;
}
// Por que a empresa ainda não pode enviar (null = pode). Conferido ao ligar e a cada envio.
export function senderProblem(s: SenderRow | null, policy: SenderPolicy, slug: string): string | null {
  const service = emailServiceProblem(policy);
  if (service) return service;
  if (!s?.from_address || !s.from_name) return "Configure o remetente em Marketing Digital › E-mail Marketing.";
  const address = senderAddressProblem(s.from_address, slug, policy);
  if (address) return address;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Público
// ---------------------------------------------------------------------------------------------------------------
export type AudienceContact = { id: string; name: string | null; email: string | null; opted_out_at: string | null; email_opted_out_at: string | null; created_at: string | null };

// Contatos do público (sempre dentro da empresa). "db" = sessão (prévia) ou serviço (motor). Público que não existe mais (filtro apagado, lista que saiu) = ninguém: nunca manda para todos por engano.
export async function audienceContacts(db: Db, clientId: string, audience: Audience): Promise<{ contacts: AudienceContact[]; total: number }> {
  const resolved = await resolveAudienceWith(db, clientId, audience);
  if (!resolved) return { contacts: [], total: 0 };
  const [rows, total] = await Promise.all([
    listRows(clientId, resolved.apply, resolved.order ?? ["last_activity", false], EMAIL_LIMITS.perExecution, db),
    countList(clientId, resolved.apply, db),
  ]);
  const ids = rows.map((r) => r.id);
  const contacts: AudienceContact[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("contacts").select("id, name, email, opted_out_at, email_opted_out_at, created_at").eq("client_id", clientId).is("merged_into", null).in("id", ids.slice(i, i + 200));
    contacts.push(...((data ?? []) as AudienceContact[]));
  }
  const order = new Map(ids.map((id, i) => [id, i]));
  contacts.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { contacts, total };
}

export type AudiencePreview = { estimate: AudienceEstimate; eligible: { id: string; name: string | null; email: string }[]; reasons: Record<string, number> };
export async function previewAudience(db: Db, clientId: string, audience: Audience): Promise<AudiencePreview> {
  const { contacts, total } = await audienceContacts(db, clientId, audience);
  const estimate = estimateAudience(contacts as ContactMail[], total);
  const reasons: Record<string, number> = {};
  const eligible: AudiencePreview["eligible"] = [];
  for (const c of contacts) {
    const why = emailIneligibleReason(c);
    if (why) reasons[why] = (reasons[why] ?? 0) + 1;
    else if (eligible.length < EMAIL_LIMITS.previewList) eligible.push({ id: c.id, name: c.name, email: c.email! });
  }
  return { estimate, eligible, reasons };
}

// ---------------------------------------------------------------------------------------------------------------
// Execuções: quando chega a hora, o público é resolvido DE NOVO e cada contato vira uma linha
// ---------------------------------------------------------------------------------------------------------------
type Machine = { id: string; client_id: string; audience: unknown; schedule: unknown; next_run_at: string; min_interval_days: number | null };

async function startExecution(db: AdminDb, m: Machine, now: Date): Promise<"started" | "lost" | "failed"> {
  const { data: client } = await db.from("clients").select("timezone").eq("id", m.client_id).maybeSingle();
  const tz = client?.timezone ?? "America/Sao_Paulo";
  const schedule = isSchedule(m.schedule) ? (m.schedule as Schedule) : null;
  const next = schedule ? nextRunAfter(schedule, new Date(m.next_run_at) > now ? new Date(m.next_run_at) : now, tz) : null;
  // Compare-and-set: se outra execução do agendador já pegou este horário, esta desiste (nunca abre duas rodadas).
  const { data: won } = await db.from("automations").update({ next_run_at: next ? next.toISOString() : null, last_run_at: now.toISOString() })
    .eq("id", m.id).eq("next_run_at", m.next_run_at).eq("active", true).is("archived_at", null).select("id").maybeSingle();
  if (!won) return "lost";

  const audience = machineAudience(m.audience);
  const { data: exec } = await db.from("email_marketing_executions")
    .insert({ client_id: m.client_id, automation_id: m.id, scheduled_for: m.next_run_at, filters: audience }).select("id").single();
  if (!exec) return "failed";
  try {
    const { contacts, total } = await audienceContacts(db, m.client_id, audience);
    const estimate = estimateAudience(contacts as ContactMail[], total);
    const rows = contacts.map((c) => {
      const why = emailIneligibleReason(c);
      return {
        client_id: m.client_id, automation_id: m.id, contact_id: c.id, step: 0, due_at: now.toISOString(),
        status: why ? "pulado" : "agendado", reason: why, channel: "email", event_key: exec.id,
      };
    });
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db.from("automation_runs").insert(rows.slice(i, i + 500));
      if (error) throw new Error(error.message);
    }
    await db.from("email_marketing_executions").update({
      status: "concluida", found: estimate.found, with_email: estimate.withEmail, ineligible: estimate.ineligible, queued: estimate.willSend,
      error: estimate.truncated ? `O público passou de ${EMAIL_LIMITS.perExecution} contatos: só os ${EMAIL_LIMITS.perExecution} mais recentes entraram nesta rodada.` : null,
    }).eq("id", exec.id);
    return "started";
  } catch (e) {
    await db.from("email_marketing_executions").update({ status: "falhou", error: String((e as Error)?.message ?? e).slice(0, 500) }).eq("id", exec.id);
    return "failed";
  }
}

// (Cada rodada tem event_key novo, então o índice único por execução só barra o mesmo contato duas vezes na mesma rodada.)
// Abre as execuções que venceram (máquina ligada, não arquivada, com next_run_at no passado). Uma máquina com
// problema nunca impede as outras.
export async function startDueExecutions(only?: string, now = new Date()) {
  if (emailServiceProblem()) return 0; // serviço desligado: nenhuma rodada abre
  const db = createAdminClient();
  let q = db.from("automations").select("id, client_id, audience, schedule, next_run_at, min_interval_days")
    .eq("kind", "email_marketing").eq("active", true).is("archived_at", null).not("next_run_at", "is", null).lte("next_run_at", now.toISOString()).limit(50);
  if (only) q = q.eq("id", only);
  const { data } = await q;
  let started = 0;
  for (const m of (data ?? []) as Machine[]) {
    try { if ((await startExecution(db, m, now)) === "started") started++; } catch { /* a próxima rodada tenta de novo */ }
  }
  return started;
}

// ---------------------------------------------------------------------------------------------------------------
// Envio da fila
// ---------------------------------------------------------------------------------------------------------------
type Run = { id: string; client_id: string; automation_id: string; contact_id: string; event_key: string | null; created_at: string; step: number; appointment_id: string | null; conversation_id: string | null; attempts?: number };
type Outcome = "sent" | "skipped" | "failed" | "postponed";
export type ClientCtx = {
  slug: string; timezone: string; name: string; city: string; quiet: { start: string; end: string } | null; sender: SenderRow | null;
  brand: { primary: string; logoUrl: string | null; headerTone: LogoTone }; sentToday: number;
};
type Ctx = {
  db: AdminDb; now: Date; policy: SenderPolicy;
  machines: Map<string, Promise<unknown>>;
  templates: Map<string, Promise<{ subject: string; body: string; button_label: string | null; button_url: string | null; active: boolean; archived_at: string | null } | null>>;
  clients: Map<string, Promise<ClientCtx>>;
};
const memo = <T,>(m: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => m.get(key) ?? (m.set(key, load()), m.get(key)!);

export async function loadClient(db: AdminDb, clientId: string, now: Date): Promise<ClientCtx> {
  const [{ data: c }, { data: s }, sender, brand] = await Promise.all([
    db.from("clients").select("slug, name, city, timezone").eq("id", clientId).maybeSingle(),
    db.from("client_settings").select("quiet_start, quiet_end").eq("client_id", clientId).maybeSingle(),
    getSender(db, clientId),
    getBrand(clientId, true),
  ]);
  const timezone = c?.timezone ?? "America/Sao_Paulo";
  const { count } = await db.from("automation_runs").select("id", { count: "exact", head: true })
    .eq("client_id", clientId).eq("channel", "email").eq("status", "enviado").gte("sent_at", dayStart(now, 0, timezone).toISOString());
  return {
    slug: c?.slug ?? "", timezone, name: c?.name ?? "", city: (c?.city ?? "").split(",")[0], quiet: s ? { start: s.quiet_start, end: s.quiet_end } : null, sender,
    brand: { primary: brand.colors.primary, logoUrl: emailLogoFor(brand, sender?.logo_tone ?? "escuro"), headerTone: sender?.logo_tone ?? "escuro" }, sentToday: count ?? 0,
  };
}

const TRANSIENT = /rate.?limit|too many requests|429|timeout|ETIMEDOUT|ECONNRESET|fetch failed/i;

type Helpers = { set: (patch: Record<string, unknown>) => PromiseLike<unknown>; skip: (r: string) => Promise<Outcome>; fail: (r: string) => Promise<Outcome>; postpone: (d: Date) => Promise<Outcome> };
export type TemplateRow = { subject: string; body: string; button_label: string | null; button_url: string | null; active: boolean; archived_at: string | null };
type MachineRow = {
  kind: string; active: boolean; archived_at: string | null; email_template_id: string | null; audience: unknown; min_interval_days: number | null;
  steps: unknown; trigger_event: string | null; channels: string[] | null; stop_when?: string[] | null;
};

// Monta e envia o e-mail (mesmo caminho para o E-mail Marketing, o passo de e-mail de uma Máquina e o envio individual):
// variáveis sem valor nunca saem cruas, o remetente é o da empresa, o rodapé leva o link de descadastro e o cabeçalho de clique único.
export async function sendMarketingMail(
  client: Pick<ClientCtx, "name" | "city" | "brand" | "sender">, contact: { id: string | null; email: string }, template: Pick<TemplateRow, "subject" | "body" | "button_label" | "button_url">,
  vars: Record<string, string>, idempotencyKey: string, opts: { test?: boolean } = {},
): Promise<EmailResult | { ok: false; unfilled: true }> {
  const subject = renderEmailText(template.subject, vars), body = renderEmailText(template.body, vars);
  const label = template.button_label ? renderEmailText(template.button_label, vars) : null;
  if (hasUnfilledVariable(subject) || hasUnfilledVariable(body) || (label && hasUnfilledVariable(label))) return { ok: false, unfilled: true };
  const mail = buildMarketingEmail({
    companyName: client.name, primary: client.brand.primary, logoUrl: client.brand.logoUrl, headerTone: client.brand.headerTone, body, buttonLabel: label, buttonUrl: template.button_url,
    footerLines: [client.name + (client.city ? ` · ${client.city}` : "")],
    // Teste: o link de descadastro NÃO aponta para nenhum contato (clicar nele não descadastra ninguém).
    unsubscribeUrl: contact.id && !opts.test ? unsubscribeUrl(contact.id) : `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/sair-email/teste`,
  });
  const sender = client.sender!;
  return sendEmail(contact.email, opts.test ? `[TESTE] ${subject}` : subject, mail.html, {
    from: formatFrom(sender.from_name!, sender.from_address!), replyTo: sender.reply_to ?? undefined, text: mail.text, idempotencyKey, testLabel: vars.nome, bulk: true,
    ...(contact.id && !opts.test ? { headers: { "List-Unsubscribe": `<${unsubscribeOneClickUrl(contact.id)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
  });
}

async function deliver(ctx: Ctx, run: Run, client: ClientCtx, contact: { id: string; email: string | null }, template: TemplateRow, vars: Record<string, string>, h: Helpers): Promise<Outcome> {
  const r = await sendMarketingMail(client, { id: contact.id, email: contact.email! }, template, vars, `naya-mkt-${run.id}`);
  if (!r.ok && "unfilled" in r) return h.skip("O template usa uma informação que não existe para este contato.");
  // Cota global do Resend acabou: nada saiu; a linha volta para a fila e tenta quando a cota renova (não conta como tentativa).
  if (!r.ok && "quota" in r && r.quota) return h.postpone(quotaRetryAt(r.quota, ctx.now));
  if (!r.ok) {
    // Erro temporário: tenta de novo em 2 min, no máximo MAX_SEND_ATTEMPTS vezes no total (a chave de idempotência evita duplicar).
    if (TRANSIENT.test(r.error)) {
      const failed = (run.attempts ?? 0) + 1;
      if (failed < MAX_SEND_ATTEMPTS) { await h.set({ attempts: failed, last_error: r.error.slice(0, 300) }); return h.postpone(new Date(ctx.now.getTime() + 2 * 60000)); }
      return h.fail(`Não foi possível enviar depois de ${failed} tentativas: ${r.error.slice(0, 250)}`);
    }
    return h.fail(r.error.slice(0, 300));
  }
  client.sentToday++;
  await h.set({ status: "enviado", sent_at: new Date().toISOString(), provider_id: r.id });
  return "sent";
}

async function processRun(ctx: Ctx, run: Run): Promise<Outcome> {
  const { db, now } = ctx;
  const set = (patch: Record<string, unknown>) => db.from("automation_runs").update(patch).eq("id", run.id);
  const skip = async (reason: string): Promise<Outcome> => { await set({ status: "pulado", reason }); return "skipped"; };
  const fail = async (reason: string): Promise<Outcome> => { await set({ status: "falhou", reason }); return "failed"; };
  const postpone = async (due: Date): Promise<Outcome> => { await set({ status: "agendado", claimed_at: null, due_at: due.toISOString() }); return "postponed"; };
  const h: Helpers = { set, skip, fail, postpone };

  const machine = (await memo(ctx.machines, run.automation_id, async () =>
    (await db.from("automations").select("kind, active, archived_at, email_template_id, audience, min_interval_days, steps, trigger_event, channels, stop_when").eq("id", run.automation_id).maybeSingle()).data)) as MachineRow | null;
  if (!machine || (machine.kind !== "email_marketing" && machine.kind !== "personalizada")) return fail("Máquina de e-mail não encontrada.");
  if (machine.archived_at) return skip("Máquina arquivada.");
  if (!machine.active) return skip("Máquina desligada.");
  if (machine.kind === "personalizada") return processEventEmail(ctx, run, machine, h);

  // Template reconferido na hora: desativado depois de ligar = esta rodada pula (os outros canais não são afetados).
  const template = machine.email_template_id ? await loadTemplate(ctx, run.client_id, machine.email_template_id) : null;
  if (!template || !template.active || template.archived_at) return skip("Template desativado.");

  const client = await memo(ctx.clients, run.client_id, () => loadClient(db, run.client_id, now));
  const problem = senderProblem(client.sender, ctx.policy, client.slug);
  if (problem) return fail(problem);

  const { data: contact } = await db.from("contacts").select("id, name, email, opted_out_at, email_opted_out_at, created_at").eq("id", run.contact_id).eq("client_id", run.client_id).maybeSingle();
  if (!contact) return skip("Contato não encontrado.");
  const ineligible = emailIneligibleReason(contact);
  if (ineligible) return skip(ineligible);

  // Os filtros valem na hora do envio, não só quando a rodada abriu.
  const resolved = await resolveAudienceWith(db, run.client_id, machineAudience(machine.audience));
  if (!resolved) return skip("O público da máquina não existe mais.");
  const { data: stillIn } = await resolved.apply(db.from("contact_crm").select("id").eq("client_id", run.client_id).eq("id", run.contact_id)).maybeSingle();
  if (!stillIn) return skip("Contato não atende mais ao público da máquina.");

  // Silêncio global: adia (nunca pula) para o próximo horário permitido.
  if (client.quiet && isQuietNow(now, client.timezone, client.quiet.start, client.quiet.end)) {
    return postpone(nextAllowedSend(now, client.timezone, client.quiet, null));
  }
  if (dailyCapReached(client.sentToday)) return postpone(new Date(dayStart(now, 1, client.timezone).getTime() + 9 * 3600000));

  const [{ data: sameMachine }, { data: anyMarketing }] = await Promise.all([
    db.from("automation_runs").select("sent_at").eq("automation_id", run.automation_id).eq("contact_id", run.contact_id).eq("status", "enviado").neq("event_key", run.event_key ?? "").order("sent_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("automation_runs").select("sent_at").eq("client_id", run.client_id).eq("contact_id", run.contact_id).eq("channel", "email").eq("status", "enviado").order("sent_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const tooSoon = frequencyBlock({
    lastSentSameMachine: sameMachine?.sent_at ?? null, minIntervalDays: machine.min_interval_days ?? EMAIL_LIMITS.defaultMinIntervalDays,
    lastSentAnyMarketing: anyMarketing?.sent_at ?? null, now,
  });
  if (tooSoon) return skip(tooSoon);

  const vars = (await contactVars(run.client_id, [run.contact_id])).get(run.contact_id) ?? {};
  return deliver(ctx, run, client, contact, template, vars, h);
}

const loadTemplate = (ctx: Ctx, clientId: string, templateId: string) =>
  memo(ctx.templates, templateId, async () =>
    (await ctx.db.from("email_templates").select("subject, body, button_label, button_url, active, archived_at").eq("id", templateId).eq("client_id", clientId).maybeSingle()).data);

// Passo de e-mail de uma Máquina (kind 'personalizada'): nasce de um evento (agendamento, conversa), então vale a mesma
// reconferência do chat (o gatilho ainda vale?) e NÃO valem os filtros de público nem as regras de frequência do marketing.
// Valem: descadastro, silêncio, teto por contato/dia da C.1 e as variáveis do atendimento. O teto diário da empresa não
// adia estes (um e-mail de pós-atendimento atrasado um dia fica fora de contexto), mas eles contam nele.
async function processEventEmail(ctx: Ctx, run: Run, machine: MachineRow, h: Helpers): Promise<Outcome> {
  const { db, now } = ctx;
  const steps = (machine.steps as { channels?: string[]; email_template_id?: string }[] | null) ?? [];
  const step = steps[run.step];
  if (!step) return h.skip("Passo não encontrado.");
  if (!(Array.isArray(step.channels) ? step.channels : machine.channels ?? []).includes("email")) return h.skip("Este canal foi retirado deste passo.");
  if (!step.email_template_id) return h.skip("Passo sem template de e-mail.");
  if (emailServiceProblem()) return h.skip("Serviço de e-mail ainda não ligado.");
  if (!machine.trigger_event || !isMachineTrigger(machine.trigger_event)) return h.fail("Gatilho desconhecido.");
  const trigger = machine.trigger_event;

  const template = await loadTemplate(ctx, run.client_id, step.email_template_id);
  if (!template || !template.active || template.archived_at) return h.skip("Template desativado.");
  const client = await memo(ctx.clients, run.client_id, () => loadClient(db, run.client_id, now));
  const problem = senderProblem(client.sender, ctx.policy, client.slug);
  if (problem) return h.fail(problem);

  const { data: contact } = await db.from("contacts").select("id, name, email, opted_out_at, email_opted_out_at").eq("id", run.contact_id).eq("client_id", run.client_id).maybeSingle();
  if (!contact) return h.skip("Contato não encontrado.");
  const ineligible = emailIneligibleReason(contact);
  if (ineligible) return h.skip(ineligible);

  // Gatilho ainda vale? (agendamento mudou de situação, conversa reaberta...)
  let appt: { starts_at: string; status: string; offerings: unknown; professionals: unknown } | null = null;
  let convStatus: string | null = null;
  if (run.appointment_id) {
    appt = (await db.from("appointments")
      .select("starts_at, status, offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name)")
      .eq("id", run.appointment_id).eq("client_id", run.client_id).maybeSingle()).data;
  }
  if (run.conversation_id) {
    convStatus = (await db.from("conversations").select("status").eq("id", run.conversation_id).eq("client_id", run.client_id).maybeSingle()).data?.status ?? null;
  }
  const stale = triggerStillHolds(trigger, { appointmentStatus: appt?.status, appointmentStartsAt: appt?.starts_at, conversationStatus: convStatus }, now);
  if (stale) return h.skip(stale);
  const stopped = await machineStopSkip(db, run, machine.stop_when ?? null, trigger);
  if (stopped.kind === "stop") return h.skip(stopped.reason);
  if (stopped.kind === "unreadable") {
    // Não deu para conferir: NUNCA envia. Tenta de novo em 2 min, no máximo MAX_SEND_ATTEMPTS vezes no total; depois falha com o motivo.
    const failed = (run.attempts ?? 0) + 1;
    if (failed < MAX_SEND_ATTEMPTS) { await h.set({ attempts: failed, last_error: stopped.error }); return h.postpone(new Date(now.getTime() + 2 * 60000)); }
    await h.set({ attempts: failed, last_error: stopped.error });
    return h.fail(STOP_UNREADABLE_REASON);
  }

  if (client.quiet && isQuietNow(now, client.timezone, client.quiet.start, client.quiet.end)) {
    return h.postpone(nextAllowedSend(now, client.timezone, client.quiet, null));
  }
  const { count: sentToday } = await db.from("automation_runs").select("id", { count: "exact", head: true })
    .eq("client_id", run.client_id).eq("contact_id", run.contact_id).eq("channel", "email").eq("status", "enviado").gte("sent_at", dayStart(now, 0, client.timezone).toISOString());
  if (machineDailyCapReached(sentToday ?? 0)) return h.skip("Limite diário de mensagens para este cliente no E-mail atingido.");

  const vars = { ...((await contactVars(run.client_id, [run.contact_id])).get(run.contact_id) ?? {}) };
  if (appt) {
    const when = new Date(appt.starts_at);
    vars.servico = (appt.offerings as { name: string } | null)?.name ?? "seu atendimento";
    vars.profissional = (appt.professionals as { name: string } | null)?.name ?? "nossa equipe";
    vars.data = when.toLocaleDateString("pt-BR", { timeZone: client.timezone, day: "2-digit", month: "2-digit" });
    vars.hora = when.toLocaleTimeString("pt-BR", { timeZone: client.timezone, hour: "2-digit", minute: "2-digit" });
  }
  return deliver(ctx, run, client, contact, template, vars, h);
}

export type EmailProcessResult = { processed: number; sent: number; skipped: number; failed: number; postponed: number };
const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

// Envia a fila de e-mail dentro de um orçamento de tempo (a rota tem 60 s). O Resend aceita poucas chamadas por
// segundo, então os envios saem em sequência com um respiro; o que sobrar fica para o próximo ciclo.
export async function processEmailMarketing(budgetMs = 40000, now = new Date()): Promise<EmailProcessResult> {
  const result: EmailProcessResult = { processed: 0, sent: 0, skipped: 0, failed: 0, postponed: 0 };
  const off = emailServiceProblem() !== null;
  const db = createAdminClient();
  const ctx: Ctx = { db, now, policy: senderPolicy(), machines: new Map(), templates: new Map(), clients: new Map() };
  const stop = Date.now() + budgetMs;
  while (Date.now() < stop) {
    const { data: runs } = await db.rpc("claim_email_marketing_runs", { batch: EMAIL_LIMITS.claimBatch });
    if (!runs?.length) break;
    let handledEvent = false;
    for (const run of runs as Run[]) {
      if (Date.now() >= stop) {
        await db.from("automation_runs").update({ status: "agendado", claimed_at: null }).eq("id", run.id); // devolve o que não deu tempo
        continue;
      }
      if (off) {
        // Serviço desligado: a fila de MARKETING fica intacta (devolvida); o e-mail disparado por evento, que ficaria velho,
        // é pulado com o motivo. Os eventos vêm primeiro na fila: quando o lote não tem mais nenhum, acabou.
        const m = (await memo(ctx.machines, run.automation_id, async () =>
          (await db.from("automations").select("kind").eq("id", run.automation_id).maybeSingle()).data)) as { kind: string } | null;
        if (m?.kind === "personalizada") {
          await db.from("automation_runs").update({ status: "pulado", reason: "Serviço de e-mail ainda não ligado." }).eq("id", run.id);
          result.processed++; result.skipped++; handledEvent = true;
        } else {
          await db.from("automation_runs").update({ status: "agendado", claimed_at: null }).eq("id", run.id);
        }
        continue;
      }
      const outcome = await processRun(ctx, run).catch(async (e) => {
        await db.from("automation_runs").update({ status: "falhou", reason: String((e as Error)?.message ?? e).slice(0, 300) }).eq("id", run.id);
        return "failed" as Outcome;
      });
      result.processed++;
      result[outcome === "sent" ? "sent" : outcome === "skipped" ? "skipped" : outcome === "failed" ? "failed" : "postponed"]++;
      if (outcome === "sent") await wait(300);
    }
    if (off && !handledEvent) break;
  }
  return result;
}
