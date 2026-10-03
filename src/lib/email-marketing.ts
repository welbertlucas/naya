import "server-only";
import { getBrand } from "@/lib/brand-kit-data";
import { isQuietNow, nextAllowedSend } from "@/lib/core-rules";
import { sendEmail } from "@/lib/email";
import {
  EMAIL_LIMITS, type AudienceEstimate, type ContactMail, type MarketingFilters, type Schedule,
  buildMarketingEmail, dailyCapReached, emailIneligibleReason, estimateAudience, formatFrom, frequencyBlock, hasUnfilledVariable,
  isMarketingFilters, isSchedule, matchesCreated, nextRunAfter, parseAllowedDomains, renderEmailText, senderAddressProblem, sharedDomains, type SenderPolicy,
} from "@/lib/email-marketing-rules";
import { unsubscribeOneClickUrl, unsubscribeUrl } from "@/lib/email-unsubscribe";
import { dayStart } from "@/lib/period";
import { applyConditions, listRows, countList } from "@/lib/radar";
import { createAdminClient } from "@/lib/supabase/admin";
import { contactVars } from "@/lib/templates";

// E-mail Marketing (C.2). Não é um sistema de campanhas à parte: cada máquina é uma linha de "automations"
// (kind = 'email_marketing') e cada contato de cada rodada é uma linha de "automation_runs" (channel = 'email',
// event_key = id da execução). Este arquivo faz três coisas: (1) resolver o público e estimá-lo; (2) abrir uma
// execução quando chega a hora (cria uma linha por contato: na fila ou já pulada com o motivo); (3) enviar a fila,
// reconferindo TUDO na hora de cada envio (a prévia nunca é confiada).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type AdminDb = ReturnType<typeof createAdminClient>;

export const allowedFromDomains = () => parseAllowedDomains(process.env.EMAIL_ALLOWED_FROM_DOMAINS);
export function senderPolicy(): SenderPolicy {
  const allowed = allowedFromDomains();
  return { allowed, shared: sharedDomains(allowed, parseAllowedDomains(process.env.EMAIL_SHARED_DOMAIN)) };
}

export type SenderRow = { from_name: string | null; from_address: string | null; reply_to: string | null };
export async function getSender(db: Db, clientId: string): Promise<SenderRow | null> {
  const { data } = await db.from("client_email_settings").select("from_name, from_address, reply_to").eq("client_id", clientId).maybeSingle();
  return data ?? null;
}
// Serviço de e-mail ligado? Só com TUDO configurado: chave do Resend, domínios autorizados, domínio compartilhado (que
// precisa estar na lista), segredo dos links de descadastro e endereço do site. Sem isso o E-mail Marketing fica desligado
// (não liga, não abre rodada, não envia), mas templates e máquinas continuam podendo ser criados e editados.
export const EMAIL_SERVICE_OFF = "Serviço de e-mail ainda não ligado. Você já pode criar templates e montar máquinas; o envio libera quando a Naya concluir a configuração do e-mail.";
export function emailServiceProblem(policy: SenderPolicy = senderPolicy()): string | null {
  const ready = !!process.env.RESEND_API_KEY && policy.allowed.length > 0 && parseAllowedDomains(process.env.EMAIL_SHARED_DOMAIN).length > 0
    && policy.shared.length > 0 && !!process.env.NAYA_SECRET && !!process.env.NEXT_PUBLIC_SITE_URL;
  return ready ? null : EMAIL_SERVICE_OFF;
}
// Por que a empresa ainda não pode enviar (null = pode). Conferido ao ligar e a cada envio.
export function senderProblem(s: SenderRow | null, policy: SenderPolicy, slug: string): string | null {
  const service = emailServiceProblem(policy);
  if (service) return service;
  if (!s?.from_address || !s.from_name) return "Configure o remetente em Configurações → E-mail.";
  const address = senderAddressProblem(s.from_address, slug, policy);
  if (address) return address;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Público
// ---------------------------------------------------------------------------------------------------------------
export type AudienceContact = { id: string; name: string | null; email: string | null; opted_out_at: string | null; email_opted_out_at: string | null; created_at: string | null };

// Contatos que casam com os filtros (sempre dentro da empresa). "db" = sessão (prévia) ou serviço (motor).
export async function audienceContacts(db: Db, clientId: string, filters: MarketingFilters, now = new Date()): Promise<{ contacts: AudienceContact[]; total: number }> {
  const apply = (q: unknown) => applyConditions(q, filters);
  const [rows, total] = await Promise.all([
    listRows(clientId, apply, ["last_activity", false], EMAIL_LIMITS.perExecution, db),
    countList(clientId, apply, db),
  ]);
  const ids = rows.map((r) => r.id);
  const contacts: AudienceContact[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("contacts").select("id, name, email, opted_out_at, email_opted_out_at, created_at").eq("client_id", clientId).in("id", ids.slice(i, i + 200));
    contacts.push(...((data ?? []) as AudienceContact[]));
  }
  const order = new Map(ids.map((id, i) => [id, i]));
  contacts.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { contacts: contacts.filter((c) => matchesCreated(filters, c.created_at, now)), total };
}

export type AudiencePreview = { estimate: AudienceEstimate; eligible: { id: string; name: string | null; email: string }[]; reasons: Record<string, number> };
export async function previewAudience(db: Db, clientId: string, filters: MarketingFilters): Promise<AudiencePreview> {
  const { contacts, total } = await audienceContacts(db, clientId, filters);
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

  const filters = isMarketingFilters(m.audience) ? m.audience : {};
  const { data: exec } = await db.from("email_marketing_executions")
    .insert({ client_id: m.client_id, automation_id: m.id, scheduled_for: m.next_run_at, filters }).select("id").single();
  if (!exec) return "failed";
  try {
    const { contacts, total } = await audienceContacts(db, m.client_id, filters, now);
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
type Run = { id: string; client_id: string; automation_id: string; contact_id: string; event_key: string | null; created_at: string };
type Outcome = "sent" | "skipped" | "failed" | "postponed";
type ClientCtx = {
  slug: string; timezone: string; name: string; city: string; quiet: { start: string; end: string } | null; sender: SenderRow | null;
  brand: { primary: string; logoUrl: string | null }; sentToday: number;
};
type Ctx = {
  db: AdminDb; now: Date; policy: SenderPolicy;
  machines: Map<string, Promise<{ kind: string; active: boolean; archived_at: string | null; email_template_id: string | null; audience: unknown; min_interval_days: number | null } | null>>;
  templates: Map<string, Promise<{ subject: string; body: string; button_label: string | null; button_url: string | null; active: boolean; archived_at: string | null } | null>>;
  clients: Map<string, Promise<ClientCtx>>;
};
const memo = <T,>(m: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => m.get(key) ?? (m.set(key, load()), m.get(key)!);

async function loadClient(db: AdminDb, clientId: string, now: Date): Promise<ClientCtx> {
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
    brand: { primary: brand.colors.primary, logoUrl: brand.logoUrl }, sentToday: count ?? 0,
  };
}

const TRANSIENT = /rate.?limit|too many requests|429|timeout|ETIMEDOUT|ECONNRESET|fetch failed/i;

async function processRun(ctx: Ctx, run: Run): Promise<Outcome> {
  const { db, now } = ctx;
  const set = (patch: Record<string, unknown>) => db.from("automation_runs").update(patch).eq("id", run.id);
  const skip = async (reason: string): Promise<Outcome> => { await set({ status: "pulado", reason }); return "skipped"; };
  const fail = async (reason: string): Promise<Outcome> => { await set({ status: "falhou", reason }); return "failed"; };
  const postpone = async (due: Date): Promise<Outcome> => { await set({ status: "agendado", claimed_at: null, due_at: due.toISOString() }); return "postponed"; };

  const machine = await memo(ctx.machines, run.automation_id, async () =>
    (await db.from("automations").select("kind, active, archived_at, email_template_id, audience, min_interval_days").eq("id", run.automation_id).maybeSingle()).data);
  if (!machine || machine.kind !== "email_marketing") return fail("Máquina de e-mail não encontrada.");
  if (machine.archived_at) return skip("Máquina arquivada.");
  if (!machine.active) return skip("Máquina desligada.");

  // Template reconferido na hora: desativado depois de ligar = esta rodada pula (os outros canais não são afetados).
  const template = machine.email_template_id
    ? await memo(ctx.templates, machine.email_template_id, async () =>
      (await db.from("email_templates").select("subject, body, button_label, button_url, active, archived_at").eq("id", machine.email_template_id!).eq("client_id", run.client_id).maybeSingle()).data)
    : null;
  if (!template || !template.active || template.archived_at) return skip("Template desativado.");

  const client = await memo(ctx.clients, run.client_id, () => loadClient(db, run.client_id, now));
  const problem = senderProblem(client.sender, ctx.policy, client.slug);
  if (problem) return fail(problem);

  const { data: contact } = await db.from("contacts").select("id, name, email, opted_out_at, email_opted_out_at, created_at").eq("id", run.contact_id).eq("client_id", run.client_id).maybeSingle();
  if (!contact) return skip("Contato não encontrado.");
  const ineligible = emailIneligibleReason(contact);
  if (ineligible) return skip(ineligible);

  // Os filtros valem na hora do envio, não só quando a rodada abriu.
  const filters = isMarketingFilters(machine.audience) ? machine.audience : {};
  const { data: stillIn } = await applyConditions(db.from("contact_crm").select("id").eq("client_id", run.client_id).eq("id", run.contact_id), filters).maybeSingle();
  if (!stillIn || !matchesCreated(filters, contact.created_at, now)) return skip("Contato não atende mais aos filtros da máquina.");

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
  const subject = renderEmailText(template.subject, vars), body = renderEmailText(template.body, vars);
  const label = template.button_label ? renderEmailText(template.button_label, vars) : null;
  if (hasUnfilledVariable(subject) || hasUnfilledVariable(body) || (label && hasUnfilledVariable(label))) return skip("O template usa uma informação que não existe para este contato.");

  const mail = buildMarketingEmail({
    companyName: client.name, primary: client.brand.primary, logoUrl: client.brand.logoUrl, body, buttonLabel: label, buttonUrl: template.button_url,
    footerLines: [client.name + (client.city ? ` · ${client.city}` : "")], unsubscribeUrl: unsubscribeUrl(contact.id),
  });
  const sender = client.sender!;
  const r = await sendEmail(contact.email!, subject, mail.html, {
    from: formatFrom(sender.from_name!, sender.from_address!), replyTo: sender.reply_to ?? undefined, text: mail.text, idempotencyKey: `naya-mkt-${run.id}`,
    headers: { "List-Unsubscribe": `<${unsubscribeOneClickUrl(contact.id)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  });
  if (!r.ok) return TRANSIENT.test(r.error) ? postpone(new Date(now.getTime() + 2 * 60000)) : fail(r.error.slice(0, 300));

  client.sentToday++;
  await set({ status: "enviado", sent_at: new Date().toISOString(), provider_id: r.id });
  return "sent";
}

export type EmailProcessResult = { processed: number; sent: number; skipped: number; failed: number; postponed: number };
const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

// Envia a fila de e-mail dentro de um orçamento de tempo (a rota tem 60 s). O Resend aceita poucas chamadas por
// segundo, então os envios saem em sequência com um respiro; o que sobrar fica para o próximo ciclo.
export async function processEmailMarketing(budgetMs = 40000, now = new Date()): Promise<EmailProcessResult> {
  const result: EmailProcessResult = { processed: 0, sent: 0, skipped: 0, failed: 0, postponed: 0 };
  if (emailServiceProblem()) return result; // serviço desligado: não reivindica nada, a fila fica intacta
  const db = createAdminClient();
  const ctx: Ctx = { db, now, policy: senderPolicy(), machines: new Map(), templates: new Map(), clients: new Map() };
  const stop = Date.now() + budgetMs;
  while (Date.now() < stop) {
    const { data: runs } = await db.rpc("claim_email_marketing_runs", { batch: EMAIL_LIMITS.claimBatch });
    if (!runs?.length) break;
    for (const run of runs as Run[]) {
      if (Date.now() >= stop) {
        await db.from("automation_runs").update({ status: "agendado", claimed_at: null }).eq("id", run.id); // devolve o que não deu tempo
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
  }
  return result;
}
