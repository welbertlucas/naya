// Regras puras do E-mail Marketing (C.2): limites, templates, variáveis, filtros do público, agenda, elegibilidade,
// frequência, remetente e o layout fixo do e-mail. Sem dependência de servidor, para a tela, as actions, o motor e os
// testes usarem o mesmo código. Os limites principais também são garantidos no banco (migration 20261127000001).
import type { Conditions } from "@/lib/radar";
import { dayStart } from "@/lib/period";

export const EMAIL_LIMITS = {
  maxOn: 20, // máquinas de e-mail ligadas por empresa
  maxName: 80,
  maxSubject: 150,
  maxBody: 5000,
  maxButtonLabel: 40,
  perExecution: 5000, // contatos por execução (o resto fica de fora, com aviso)
  dailyPerCompany: 500, // e-mails de marketing por empresa por dia (a chave do Resend é única da Naya)
  perContactMinDays: 3, // o mesmo contato não recebe marketing de nenhuma máquina da empresa com menos de N dias de intervalo
  defaultMinIntervalDays: 30, // intervalo padrão entre duas execuções da MESMA máquina para o mesmo contato
  claimBatch: 50, // execuções reivindicadas por ciclo do agendador
  testsPerDay: 20, // e-mails de TESTE ("Enviar teste") por empresa por dia; não contam no teto de marketing
  previewList: 100, // contatos mostrados na lista de elegíveis
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Variáveis e templates
// ---------------------------------------------------------------------------------------------------------------
export const EMAIL_VARS: Record<string, { label: string; example: string }> = {
  primeiro_nome: { label: "Nome do cliente", example: "Carla" },
  nome: { label: "Nome completo", example: "Carla Mendes" },
  empresa: { label: "Nome da empresa", example: "Studio Exemplo" },
  cidade: { label: "Cidade da empresa", example: "São Paulo" },
  assistente: { label: "Nome da atendente virtual", example: "Naya" },
  // Só existem em Máquinas disparadas por um atendimento (não no E-mail Marketing); cada uso confere as que tem.
  servico: { label: "Serviço (só em máquinas de atendimento)", example: "Limpeza de pele" },
  profissional: { label: "Profissional (só em máquinas de atendimento)", example: "Ana" },
  data: { label: "Data do atendimento (só em máquinas de atendimento)", example: "03/11" },
  hora: { label: "Hora do atendimento (só em máquinas de atendimento)", example: "10:00" },
};
// Variáveis que o E-mail Marketing tem para qualquer contato (as de atendimento ficam de fora).
export const MARKETING_VARS = ["primeiro_nome", "nome", "empresa", "cidade", "assistente"] as const;
export const marketingVarsProblem = (text: string): string[] =>
  [...new Set([...text.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]).filter((k) => !(MARKETING_VARS as readonly string[]).includes(k)))];
export const EMAIL_EXAMPLE_VARS = Object.fromEntries(Object.entries(EMAIL_VARS).map(([k, v]) => [k, v.example])) as Record<string, string>;

// Texto original do template padrão (o mesmo da migration): "Restaurar original" volta a isto.
export const DEFAULT_TEMPLATE = {
  name: "Padrão da Naya",
  subject: "Uma novidade da {empresa} para você",
  body: "Olá, {primeiro_nome}!\n\nTemos uma novidade para você aqui na {empresa}.\n\nQualquer dúvida, é só responder este e-mail.",
  button_label: null as string | null,
  button_url: null as string | null,
};

export const unknownEmailVariables = (text: string): string[] =>
  [...new Set([...text.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]).filter((k) => !(k in EMAIL_VARS)))];
export const renderEmailText = (text: string, vars: Record<string, string>) => text.replace(/\{([a-z_]+)\}/g, (whole, k: string) => vars[k] ?? whole);
// Sobrou {variável} (ou ficou vazia) depois de preencher? Nunca sai texto cru para o cliente.
export const hasUnfilledVariable = (rendered: string) => /\{[a-z_]+\}/.test(rendered);

export type TemplateInput = { name: string; subject: string; body: string; button_label: string; button_url: string };
export type TemplateParsed = { name: string; subject: string; body: string; button_label: string | null; button_url: string | null };

export function validateTemplate(input: TemplateInput): { ok: true; value: TemplateParsed } | { ok: false; error: string } {
  const name = input.name.trim(), subject = input.subject.trim(), body = input.body.trim();
  const label = input.button_label.trim(), url = input.button_url.trim();
  if (!name) return { ok: false, error: "Dê um nome interno para o template." };
  if (name.length > EMAIL_LIMITS.maxName) return { ok: false, error: `O nome pode ter até ${EMAIL_LIMITS.maxName} caracteres.` };
  if (!subject) return { ok: false, error: "Escreva o assunto do e-mail." };
  if (subject.length > EMAIL_LIMITS.maxSubject) return { ok: false, error: `O assunto pode ter até ${EMAIL_LIMITS.maxSubject} caracteres.` };
  if (/[\r\n]/.test(subject)) return { ok: false, error: "O assunto deve ter uma linha só." };
  if (!body) return { ok: false, error: "Escreva o conteúdo do e-mail." };
  if (body.length > EMAIL_LIMITS.maxBody) return { ok: false, error: `O conteúdo pode ter até ${EMAIL_LIMITS.maxBody} caracteres.` };
  if ((label && !url) || (!label && url)) return { ok: false, error: "O botão precisa de texto e endereço, ou de nenhum dos dois." };
  if (label.length > EMAIL_LIMITS.maxButtonLabel) return { ok: false, error: `O texto do botão pode ter até ${EMAIL_LIMITS.maxButtonLabel} caracteres.` };
  if (url && !/^https:\/\/[^\s]+$/i.test(url)) return { ok: false, error: "O endereço do botão deve começar com https://" };
  const unknown = unknownEmailVariables(`${subject}\n${body}\n${label}`);
  if (unknown.length) return { ok: false, error: `${unknown.map((k) => `{${k}}`).join(", ")} não existe. Use os botões “Inserir”.` };
  return { ok: true, value: { name, subject, body, button_label: label || null, button_url: url || null } };
}

// ---------------------------------------------------------------------------------------------------------------
// Filtros do público (reaproveitam as condições do Radar e acrescentam o que o e-mail precisa)
// ---------------------------------------------------------------------------------------------------------------
export type MarketingFilters = Conditions & {
  created_within_days?: number; // cadastrados nos últimos N dias
  created_before_days?: number; // cadastrados há mais de N dias
};
const STAGES = ["novo", "follow_up", "qualificado", "agendado", "cliente", "perdido"];
const int = (v: FormDataEntryValue | null, max = 3650) => {
  const s = String(v ?? "").trim();
  const n = Number(s);
  return s !== "" && Number.isInteger(n) && n >= 0 && n <= max ? n : undefined;
};

// Lê os filtros do formulário (só valores conhecidos passam). "Todos os contatos" = filtros vazios.
export function filtersFromForm(form: FormData): MarketingFilters {
  const f: MarketingFilters = {};
  const stages = form.getAll("pipeline_stage_in").map(String).filter((s) => STAGES.includes(s));
  if (stages.length) f.pipeline_stage_in = stages;
  const tags = [...new Set(form.getAll("tags_any").map((t) => String(t).trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
  if (tags.length) f.tags_any = tags;
  const set = <K extends keyof MarketingFilters>(k: K, v: number | undefined) => { if (v !== undefined) (f as Record<string, unknown>)[k] = v; };
  set("days_since_attendance_gte", int(form.get("days_since_attendance_gte")));
  set("days_since_attendance_lte", int(form.get("days_since_attendance_lte")));
  set("days_since_activity_gte", int(form.get("days_since_activity_gte")));
  set("visits_gte", int(form.get("visits_gte"), 10000));
  set("days_to_birthday_lte", int(form.get("days_to_birthday_lte"), 366));
  set("created_within_days", int(form.get("created_within_days")));
  set("created_before_days", int(form.get("created_before_days")));
  return f;
}

export function isMarketingFilters(v: unknown): v is MarketingFilters {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function describeFilters(f: MarketingFilters): string {
  const parts: string[] = [];
  if (f.pipeline_stage_in?.length) parts.push(`situação: ${f.pipeline_stage_in.join(", ")}`);
  if (f.tags_any?.length) parts.push(`etiqueta: ${f.tags_any.join(", ")}`);
  if (f.days_since_attendance_gte != null) parts.push(`não vem há ${f.days_since_attendance_gte}+ dias`);
  if (f.days_since_attendance_lte != null) parts.push(`última visita há até ${f.days_since_attendance_lte} dias`);
  if (f.days_since_activity_gte != null) parts.push(`sem contato há ${f.days_since_activity_gte}+ dias`);
  if (f.visits_gte != null) parts.push(`${f.visits_gte}+ visitas`);
  if (f.days_to_birthday_lte != null) parts.push(`aniversário em até ${f.days_to_birthday_lte} dias`);
  if (f.created_within_days != null) parts.push(`cadastrados nos últimos ${f.created_within_days} dias`);
  if (f.created_before_days != null) parts.push(`cadastrados há mais de ${f.created_before_days} dias`);
  return parts.join(" · ") || "Todos os contatos";
}

// Filtros por data de cadastro (a view do Radar não traz essa coluna: conferido à parte, em código).
export function matchesCreated(f: MarketingFilters, createdAt: string | null, now: Date): boolean {
  if (f.created_within_days == null && f.created_before_days == null) return true;
  if (!createdAt) return false;
  const days = (now.getTime() - new Date(createdAt).getTime()) / 86400000;
  if (f.created_within_days != null && days > f.created_within_days) return false;
  if (f.created_before_days != null && days <= f.created_before_days) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Elegibilidade (descadastro, e-mail válido) e frequência
// ---------------------------------------------------------------------------------------------------------------
export const isValidEmail = (e: string | null | undefined): e is string => !!e && e.length <= 254 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(e.trim());

export type ContactMail = { email: string | null; opted_out_at: string | null; email_opted_out_at: string | null };
// Motivo pelo qual o contato NÃO pode receber marketing; null = elegível. Quem digitou "sair" no chat também não recebe.
export function emailIneligibleReason(c: ContactMail): string | null {
  if (c.email_opted_out_at) return "Contato descadastrado do e-mail marketing.";
  if (c.opted_out_at) return "Contato pediu para não receber mensagens (sair).";
  if (!c.email || !c.email.trim()) return "Contato sem e-mail.";
  if (!isValidEmail(c.email)) return "E-mail do contato é inválido.";
  return null;
}

export type AudienceEstimate = { found: number; withEmail: number; ineligible: number; willSend: number; truncated: boolean };
export function estimateAudience(contacts: ContactMail[], total: number): AudienceEstimate {
  const withEmail = contacts.filter((c) => isValidEmail(c.email)).length;
  const willSend = contacts.filter((c) => emailIneligibleReason(c) === null).length;
  return { found: total, withEmail, ineligible: contacts.length - willSend, willSend, truncated: total > contacts.length };
}

// Regras de frequência: a MESMA máquina não repete para o mesmo contato antes de N dias; nenhuma máquina de marketing
// manda para o mesmo contato com menos de perContactMinDays de intervalo.
export function frequencyBlock(o: { lastSentSameMachine: string | null; minIntervalDays: number; lastSentAnyMarketing: string | null; now: Date }): string | null {
  const days = (iso: string) => (o.now.getTime() - new Date(iso).getTime()) / 86400000;
  if (o.lastSentSameMachine && days(o.lastSentSameMachine) < o.minIntervalDays) return `Este contato já recebeu esta máquina há menos de ${o.minIntervalDays} dias.`;
  if (o.lastSentAnyMarketing && days(o.lastSentAnyMarketing) < EMAIL_LIMITS.perContactMinDays) return `Este contato já recebeu outro e-mail de marketing há menos de ${EMAIL_LIMITS.perContactMinDays} dias.`;
  return null;
}
export const dailyCapReached = (sentToday: number) => sentToday >= EMAIL_LIMITS.dailyPerCompany;

// ---------------------------------------------------------------------------------------------------------------
// Agenda
// ---------------------------------------------------------------------------------------------------------------
export type Schedule =
  | { mode: "agora" }
  | { mode: "agendado"; at: string } // instante UTC (ISO)
  | { mode: "recorrente"; every_days: number; time: string }; // HH:MM no fuso da empresa

export function isSchedule(v: unknown): v is Schedule {
  const s = v as Schedule | null;
  if (!s || typeof s !== "object") return false;
  if (s.mode === "agora") return true;
  if (s.mode === "agendado") return typeof s.at === "string" && !Number.isNaN(Date.parse(s.at));
  if (s.mode === "recorrente") return Number.isInteger(s.every_days) && s.every_days >= 1 && s.every_days <= 365 && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time);
  return false;
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
// "2026-11-03" + "09:30" no fuso da empresa → instante UTC.
export const localToUtc = (ymd: string, hhmm: string, timezone: string) =>
  new Date(dayStart(new Date(`${ymd}T12:00:00Z`), 0, timezone).getTime() + minutesOf(hhmm) * 60000);

export function scheduleFromForm(form: FormData, timezone: string): { ok: true; value: Schedule; minInterval: number | null } | { ok: false; error: string } {
  const mode = String(form.get("mode") ?? "");
  const rawInterval = int(form.get("min_interval_days"), 365);
  const minInterval = rawInterval && rawInterval >= 1 ? rawInterval : null;
  if (mode === "agora") return { ok: true, value: { mode }, minInterval };
  if (mode === "agendado") {
    const date = String(form.get("at_date") ?? ""), time = String(form.get("at_time") ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, error: "Escolha a data e o horário do envio." };
    return { ok: true, value: { mode, at: localToUtc(date, time, timezone).toISOString() }, minInterval };
  }
  if (mode === "recorrente") {
    const every = int(form.get("every_days"), 365), time = String(form.get("every_time") ?? "");
    if (!every || every < 1) return { ok: false, error: "Diga de quantos em quantos dias o e-mail se repete (1 ou mais)." };
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, error: "Escolha o horário do envio." };
    // Recorrência nunca reenvia ao mesmo contato antes de acabar o intervalo da máquina (padrão: 30 dias).
    return { ok: true, value: { mode, every_days: every, time }, minInterval };
  }
  return { ok: false, error: "Escolha quando enviar: agora, em uma data ou de forma recorrente." };
}

// Primeira execução ao LIGAR a máquina. null = nada a marcar (data já passou, tratado por quem chama).
export function firstRunAt(s: Schedule, now: Date, timezone: string): Date | null {
  if (s.mode === "agora") return now;
  if (s.mode === "agendado") return new Date(s.at).getTime() > now.getTime() ? new Date(s.at) : null;
  const today = new Date(dayStart(now, 0, timezone).getTime() + minutesOf(s.time) * 60000);
  return today.getTime() > now.getTime() ? today : new Date(dayStart(now, 1, timezone).getTime() + minutesOf(s.time) * 60000);
}
// Próxima execução depois de uma rodada. agora/agendado são únicos; recorrente volta daqui a N dias, no mesmo horário.
export function nextRunAfter(s: Schedule, ranAt: Date, timezone: string): Date | null {
  if (s.mode !== "recorrente") return null;
  return new Date(dayStart(ranAt, s.every_days, timezone).getTime() + minutesOf(s.time) * 60000);
}
export function scheduleLabel(s: Schedule, timezone: string): string {
  if (s.mode === "agora") return "Envia assim que for ligada";
  if (s.mode === "agendado") return `Envia em ${new Date(s.at).toLocaleString("pt-BR", { timeZone: timezone, dateStyle: "short", timeStyle: "short" })}`;
  return `A cada ${s.every_days} dia(s), às ${s.time}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Remetente (por empresa)
// ---------------------------------------------------------------------------------------------------------------
export const parseAllowedDomains = (env: string | undefined): string[] =>
  (env ?? "").split(",").map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
export const senderDomain = (address: string) => address.slice(address.lastIndexOf("@") + 1).toLowerCase();
// O domínio do From precisa ser exatamente um dos verificados no Resend (nunca um domínio qualquer da empresa).
export const senderDomainAllowed = (address: string, allowed: string[]) => allowed.includes(senderDomain(address));

// Política do remetente. "allowed" = domínios verificados no Resend; "shared" = os que a Naya divide entre as empresas.
// Em domínio compartilhado o endereço é SEMPRE <slug-da-empresa>@dominio (uma empresa nunca usa o endereço de outra);
// em domínio próprio da empresa (allowed e não shared) o endereço é livre.
export type SenderPolicy = { allowed: string[]; shared: string[] };
// Sem EMAIL_SHARED_DOMAIN definido, TODO domínio autorizado é tratado como compartilhado (o lado seguro).
export const sharedDomains = (allowed: string[], envShared: string[]): string[] => (envShared.length ? envShared.filter((d) => allowed.includes(d)) : allowed);
export function senderAddressProblem(address: string, slug: string, policy: SenderPolicy): string | null {
  if (!policy.allowed.length) return "O envio de e-mail ainda não foi liberado pela Naya (nenhum domínio verificado no Resend).";
  const domain = senderDomain(address);
  if (!policy.allowed.includes(domain)) return `O domínio @${domain} não está autorizado no Resend. Domínios liberados: ${policy.allowed.map((d) => `@${d}`).join(", ")}.`;
  if (policy.shared.includes(domain) && address.slice(0, address.lastIndexOf("@")).toLowerCase() !== slug.toLowerCase()) {
    return `No domínio compartilhado da Naya (@${domain}) o remetente deve ser ${slug}@${domain}.`;
  }
  return null;
}

// Nome de exibição sem caracteres que quebram o cabeçalho From.
export const safeDisplayName = (n: string) => n.replace(/[<>"\r\n,;]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
export const formatFrom = (name: string, address: string) => `${safeDisplayName(name) || address} <${address}>`;

export type SenderInput = { from_name: string; from_address: string; reply_to: string };
export function validateSender(i: SenderInput, policy: SenderPolicy, slug: string): { ok: true; value: { from_name: string; from_address: string; reply_to: string | null } } | { ok: false; error: string } {
  const name = safeDisplayName(i.from_name), address = i.from_address.trim().toLowerCase(), reply = i.reply_to.trim().toLowerCase();
  if (!name) return { ok: false, error: "Escreva o nome que aparece como remetente." };
  if (!isValidEmail(address)) return { ok: false, error: "O e-mail do remetente (From) não é válido." };
  const problem = senderAddressProblem(address, slug, policy);
  if (problem) return { ok: false, error: problem };
  if (reply && !isValidEmail(reply)) return { ok: false, error: "O e-mail para respostas (Reply-To) não é válido." };
  return { ok: true, value: { from_name: name, from_address: address, reply_to: reply || null } };
}

// ---------------------------------------------------------------------------------------------------------------
// Layout fixo do e-mail (estilos em linha, fontes seguras: as do Kit da marca não carregam em Gmail/Outlook)
// ---------------------------------------------------------------------------------------------------------------
const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hex = (c: string | null | undefined, fallback: string) => (c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback);

export type EmailLayoutInput = {
  companyName: string; primary?: string | null; logoUrl?: string | null;
  body: string; buttonLabel?: string | null; buttonUrl?: string | null;
  footerLines?: string[]; unsubscribeUrl: string;
  headerTone?: LogoTone; // 'escuro' (padrão): cabeçalho na cor da marca; 'claro': cabeçalho branco
};
export type LogoTone = "claro" | "escuro";
export const isLogoTone = (v: unknown): v is LogoTone => v === "claro" || v === "escuro";
// Logo certo para o fundo do cabeçalho: no escuro, a versão para fundo escuro (se não houver, a principal).
export const emailLogoFor = (b: { logoUrl: string | null; logoLightUrl: string | null }, tone: LogoTone) => (tone === "escuro" ? b.logoLightUrl ?? b.logoUrl : b.logoUrl);
export function buildMarketingEmail(i: EmailLayoutInput): { html: string; text: string } {
  const primary = hex(i.primary, "#6B46E5");
  const light = i.headerTone === "claro";
  const paragraphs = i.body.trim().split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#222222;">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const logo = i.logoUrl && /^https:\/\//.test(i.logoUrl)
    ? `<img src="${esc(i.logoUrl)}" alt="${esc(i.companyName)}" height="40" style="display:block;border:0;max-height:40px;width:auto;">`
    : `<span style="font-size:20px;font-weight:700;color:${light ? primary : "#ffffff"};">${esc(i.companyName)}</span>`;
  const button = i.buttonLabel && i.buttonUrl && /^https:\/\//i.test(i.buttonUrl)
    ? `<p style="margin:24px 0 8px;"><a href="${esc(i.buttonUrl)}" style="display:inline-block;background:${primary};color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:12px 24px;border-radius:8px;">${esc(i.buttonLabel)}</a></p>`
    : "";
  const footer = (i.footerLines ?? []).filter(Boolean).map((l) => `<div>${esc(l)}</div>`).join("");
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:0;background:#f4f4f6;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f6;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td style="background:${light ? "#ffffff" : primary};${light ? "border-bottom:1px solid #eeeeee;" : ""}padding:20px 28px;">${logo}</td></tr>
<tr><td style="padding:28px;">${paragraphs}${button}</td></tr>
<tr><td style="padding:16px 28px 24px;border-top:1px solid #eeeeee;font-size:12px;line-height:1.5;color:#777777;text-align:center;">${footer}
<div style="margin-top:8px;">Você recebeu este e-mail porque é cliente de ${esc(i.companyName)}. <a href="${esc(i.unsubscribeUrl)}" style="color:#777777;">Deixar de receber e-mails de marketing</a>.</div></td></tr>
</table></td></tr></table></body></html>`;
  const text = [i.body.trim(), i.buttonLabel && i.buttonUrl ? `${i.buttonLabel}: ${i.buttonUrl}` : "", ...(i.footerLines ?? []), `Deixar de receber e-mails de marketing: ${i.unsubscribeUrl}`].filter(Boolean).join("\n\n");
  return { html, text };
}

// Token do descadastro: HMAC do contato. A parte que depende do segredo fica em email-unsubscribe.ts (server-only).
export const UNSUBSCRIBE_PATH = "/sair-email";

// Filtro "o passo desta máquina usa este template" para o PostgREST (cs = contém, em JSON). Passar a lista de objetos direto
// para .contains() vira "cs.{[object Object]}"; tem de ser o texto JSON.
export const templateInStepsFilter = (templateId: string) => JSON.stringify([{ email_template_id: templateId }]);

// Modelos para começar uma máquina "para um público" (só preenchem o formulário: nada é criado nem enviado até o usuário salvar e ligar).
export type EmailMachineModel = { key: string; name: string; text: string; filters: MarketingFilters; schedule: Schedule; min_interval_days: number };
export const EMAIL_MACHINE_MODELS: EmailMachineModel[] = [
  { key: "sumidos", name: "Quem sumiu", text: "Convida para voltar quem não vem há 60 dias ou mais.", filters: { days_since_attendance_gte: 60 }, schedule: { mode: "recorrente", every_days: 30, time: "09:00" }, min_interval_days: 30 },
  { key: "aniversariantes", name: "Aniversariantes da semana", text: "Uma mensagem para quem faz aniversário nos próximos 7 dias.", filters: { days_to_birthday_lte: 7 }, schedule: { mode: "recorrente", every_days: 7, time: "09:00" }, min_interval_days: 330 },
  { key: "novos", name: "Boas-vindas a novos clientes", text: "Dá as boas-vindas a quem se cadastrou nos últimos 7 dias.", filters: { created_within_days: 7 }, schedule: { mode: "recorrente", every_days: 7, time: "09:00" }, min_interval_days: 30 },
];
