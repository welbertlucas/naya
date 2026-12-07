import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

// Camada fina de métricas: só chama as funções do banco (fonte única, ver docs/METRICAS.md) e formata.

export type Summary = {
  conversations: number; ai_only: number; ai_only_rate: number | null; no_reply: number; handoffs: number; new_contacts: number;
  booked: number; attended: number; no_show: number; canceled: number; attendance_rate: number | null;
  sales: number; revenue: number; ticket: number | null; nps: number | null; nps_responses: number;
  by_channel: { channel: string; conversations: number }[];
};
export type Waiting = { conversation_id: string; contact_id: string; contact_name: string; channel: string; since: string; last_text: string | null }; // F57: null para quem não tem a permissão Conversas
export type TalkItem = { contact_id: string; contact_name: string; reason: "confirmar" | "faltou" | "sem_agendamento" | "insatisfeito"; detail: string; priority: number };
export type Maturity = { score: number; faqs: number; drafts: number; offerings: number; professionals: number; documents: number; pending: number; answered: string[]; next_steps: string[] };

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function toSummary(raw: Record<string, unknown>): Summary {
  return {
    ...(raw as unknown as Summary),
    revenue: Number(raw.revenue ?? 0),
    ticket: num(raw.ticket),
    attendance_rate: num(raw.attendance_rate),
    ai_only_rate: num(raw.ai_only_rate),
    nps: num(raw.nps),
    no_reply: Number(raw.no_reply ?? 0), // ausente antes da migration 20261214000037
  };
}

export async function panelCompare(clientId: string, from: string, to: string) {
  const { data, error } = await (await createClient()).rpc("panel_compare", { target: clientId, date_from: from, date_to: to });
  if (error) throw error;
  const r = data as { current: Record<string, unknown>; previous: Record<string, unknown> };
  return { current: toSummary(r.current), previous: toSummary(r.previous) };
}

// "db": acesso já restrito à empresa (conector MCP); sem ele, a sessão de quem está logado.
export type Db = Pick<Awaited<ReturnType<typeof createClient>>, "rpc">;
export async function panelSummary(clientId: string, from: string, to: string, db?: Db) {
  const { data, error } = await (db ?? await createClient()).rpc("panel_summary", { target: clientId, date_from: from, date_to: to });
  if (error) throw error;
  return toSummary(data as Record<string, unknown>);
}

// Com a sessão da pessoa (sem "db" explícito) o resultado é guardado durante a requisição: o layout e a página
// (Dashboard, Conversas) pedem a mesma lista e o banco responde uma vez só.
const waitingReplyOnce = cache(async (clientId: string): Promise<Waiting[]> => {
  const { data } = await (await createClient()).rpc("waiting_reply", { target: clientId });
  return (data ?? []) as Waiting[];
});
export async function waitingReply(clientId: string, db?: Db): Promise<Waiting[]> {
  if (!db) return waitingReplyOnce(clientId);
  const { data } = await db.rpc("waiting_reply", { target: clientId });
  return (data ?? []) as Waiting[];
}

export async function talkToday(clientId: string, db?: Db): Promise<TalkItem[]> {
  const { data } = await (db ?? await createClient()).rpc("talk_today", { target: clientId });
  return ((data ?? []) as TalkItem[]).sort((a, b) => a.priority - b.priority);
}

// Guardado durante a requisição: Primeiros passos (menu) e a página do Cérebro pedem o mesmo cálculo.
export const brainMaturity = cache(async (clientId: string): Promise<Maturity> => {
  const { data } = await (await createClient()).rpc("brain_maturity", { target: clientId });
  return data as Maturity;
});

// Variação entre dois números já calculados pelo banco (só para exibir a seta e o percentual).
export function change(current: number | null, previous: number | null) {
  if (current === null || previous === null) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return (current - previous) / previous;
}

export type ContactSummary = { visits: number; no_shows: number; sales: number; revenue: number; ticket: number | null; last_visit: string | null; next_appointment: string | null; last_nps: number | null };

export type ReferralLine = { contact_id: string; name: string | null; status: "lead" | "agendou" | "compareceu"; at: string; attended: boolean };
export type ContactProfile = {
  nps_last: number | null; nps_last_at: string | null; nps_avg: number | null; nps_count: number;
  first_channel: string | null;
  referred_by: { contact_id: string; name: string | null; code: string; status: string; at: string } | null;
  referrals: ReferralLine[];
  referral_code: string | null;
};

// Satisfação, origem e indicações do contato (calculado no banco: contact_profile).
export async function contactProfile(contactId: string): Promise<ContactProfile> {
  const { data } = await (await createClient()).rpc("contact_profile", { contact: contactId });
  const r = (data ?? {}) as Record<string, unknown>;
  return { ...(r as unknown as ContactProfile), nps_avg: num(r.nps_avg), nps_count: Number(r.nps_count ?? 0), referrals: (r.referrals as ReferralLine[] | null) ?? [] };
}

export async function contactSummary(contactId: string): Promise<ContactSummary> {
  const { data } = await (await createClient()).rpc("contact_summary", { contact: contactId });
  const r = (data ?? {}) as Record<string, unknown>;
  return { ...(r as unknown as ContactSummary), revenue: Number(r.revenue ?? 0), ticket: num(r.ticket) };
}

export type NpsGroup = { label: string; n: number; avg: number; nps: number };
export type NpsReport = {
  responses: number; nps: number | null; avg: number | null; promoters: number; passives: number; detractors: number;
  promoters_rate: number | null; passives_rate: number | null; detractors_rate: number | null;
  sent: number; response_rate: number | null; unanswered_detractors: number;
  by_professional: NpsGroup[]; by_channel: NpsGroup[]; trend: { m: string; n: number; nps: number }[];
  series: { m: string; n: number; nps: number }[]; series_unit: "day" | "week" | "month";
  by_touchpoint: NpsGroup[]; professionals: (NpsGroup & { items: NpsGroup[] }) | null;
  google: { eligible: number; asked: number; clicked: number };
};

export async function npsReport(clientId: string, from: string, to: string): Promise<NpsReport> {
  const { data, error } = await (await createClient()).rpc("nps_report", { target: clientId, date_from: from, date_to: to });
  if (error) throw error;
  const r = data as NpsReport;
  return { ...r, series: r.series ?? [], series_unit: r.series_unit ?? "month", by_touchpoint: r.by_touchpoint ?? [], professionals: r.professionals ? { ...r.professionals, label: "Profissionais" } : null, avg: num(r.avg), response_rate: num(r.response_rate), nps: num(r.nps), promoters_rate: num(r.promoters_rate), passives_rate: num(r.passives_rate), detractors_rate: num(r.detractors_rate) };
}

export type ServiceRow = {
  name: string; conversations: number; avg_wait_s: number | null; avg_handling_s: number | null; nps: number | null; nps_responses: number | null;
  avg_first_response_s?: number | null; closed?: number; booked?: number;
};
export type ServiceDashboard = {
  conversations: number; answered: number; answered_rate: number | null; by_ai: number; by_team: number;
  avg_first_response_s: number | null; avg_first_response_ai_s: number | null; avg_first_response_team_s: number | null;
  handoffs: number; avg_wait_team_s: number | null; avg_handling_s: number | null;
  booked_ai: number; booked_team: number; booked_online: number;
  by_channel: { channel: string; conversations: number; answered: number; by_ai: number }[];
  by_attendant: ServiceRow[]; by_department: ServiceRow[]; nps_ai: number | null; nps_ai_responses: number | null;
  nps_team: number | null; nps_team_responses: number | null;
};

export async function serviceDashboard(clientId: string, from: string, to: string): Promise<ServiceDashboard> {
  const { data, error } = await (await createClient()).rpc("service_dashboard", { target: clientId, date_from: from, date_to: to });
  if (error) throw error;
  const d = data as ServiceDashboard;
  return { ...d, answered_rate: num(d.answered_rate) };
}

export type HeatCell = { dow: number; hour: number; inbound: number; answered_ai: number; answered_team: number };
export async function messageHeatmap(clientId: string, from: string, to: string): Promise<HeatCell[]> {
  const { data } = await (await createClient()).rpc("message_heatmap", { target: clientId, date_from: from, date_to: to });
  return ((data ?? []) as HeatCell[]).map((c) => ({ dow: c.dow, hour: c.hour, inbound: Number(c.inbound), answered_ai: Number(c.answered_ai), answered_team: Number(c.answered_team) }));
}

export type AfterHours = { inbound: number; answered_ai: number; answered_ai_rate: number | null; avg_ai_s: number | null; latest: { at: string; replied_by: string | null }[] | null };
export async function afterHours(clientId: string, from: string, to: string): Promise<AfterHours> {
  const { data } = await (await createClient()).rpc("after_hours", { target: clientId, date_from: from, date_to: to });
  const d = (data ?? {}) as AfterHours;
  return { ...d, answered_ai_rate: num(d.answered_ai_rate) };
}

export type ConversationPath = { total: number; ia: number; ia_closed: number; equipe: number; equipe_closed: number; sem_resposta: number; sem_resposta_closed: number };
// F70: caminho das conversas do período (calculado no banco: conversation_path). Cada conversa cai em um grupo só; a soma dá o total.
export async function conversationPath(clientId: string, from: string, to: string): Promise<ConversationPath> {
  const { data } = await (await createClient()).rpc("conversation_path", { target: clientId, date_from: from, date_to: to });
  const d = (data ?? {}) as Record<string, unknown>;
  const n = (k: string) => Number(d[k] ?? 0);
  return { total: n("total"), ia: n("ia"), ia_closed: n("ia_closed"), equipe: n("equipe"), equipe_closed: n("equipe_closed"), sem_resposta: n("sem_resposta"), sem_resposta_closed: n("sem_resposta_closed") };
}

export type ReplyLayers = { total: number; cerebro: number; dados: number; menu: number; ia: number; without_ai_rate: number | null };
// Quem respondeu as mensagens da Naya (calculado no banco: reply_layers).
export async function replyLayers(clientId: string, from: string, to: string): Promise<ReplyLayers> {
  const { data } = await (await createClient()).rpc("reply_layers", { target: clientId, date_from: from, date_to: to });
  const d = (data ?? {}) as Record<string, unknown>;
  return { total: Number(d.total ?? 0), cerebro: Number(d.cerebro ?? 0), dados: Number(d.dados ?? 0), menu: Number(d.menu ?? 0), ia: Number(d.ia ?? 0), without_ai_rate: num(d.without_ai_rate) };
}

export type Alerts = { waiting: number; detractors: number; brain_pending: number; unconfirmed_tomorrow: number; team_tasks: number; rewards: number; pending_approval: number; ai_budget_pct: number | null };
// Guardado durante a requisição: o sino do layout e o Dashboard pedem os mesmos alertas.
export const alerts = cache(async (clientId: string): Promise<Alerts> => {
  const { data } = await (await createClient()).rpc("alerts", { target: clientId });
  const d = (data ?? {}) as Alerts;
  return { ...d, ai_budget_pct: num(d.ai_budget_pct) };
});

// Painel da equipe Naya: todas as empresas (calculado no banco: staff_overview; vazio para quem não é da equipe).
export type StaffClientRow = {
  id: string; slug: string; name: string; segment: string; plan: string; demo: boolean; created_at: string; daily_ai_budget_cents: number;
  members: number; channels_on: number; channels_error: number; conversations: number; ai_only: number; messages: number; new_contacts: number;
  booked: number; ai_cost_micros: number; platform_cost_micros: number; ai_today_micros: number; waiting: number; brain_pending: number; brain_score: number; last_message_at: string | null;
};
export type StaffOverview = {
  totals: { clients: number; paying: number; trial: number; demo: number; conversations: number; ai_only: number; messages: number; new_contacts: number; booked: number; ai_cost_micros: number; platform_cost_micros: number; waiting: number; channels_error: number };
  clients: StaffClientRow[];
  daily: { day: string; messages: number }[];
};
export async function staffOverview(from: string, to: string): Promise<StaffOverview> {
  const { data } = await (await createClient()).rpc("staff_overview", { date_from: from, date_to: to });
  const r = (data ?? {}) as { totals?: Record<string, unknown>; clients?: Record<string, unknown>[]; daily?: { day: string; messages: unknown }[] };
  const nums = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v]));
  return {
    totals: nums(r.totals ?? {}) as StaffOverview["totals"],
    clients: (r.clients ?? []).map((c) => ({ ...nums(c), slug: String(c.slug), name: String(c.name), id: String(c.id) }) as StaffClientRow),
    daily: (r.daily ?? []).map((d) => ({ day: d.day, messages: Number(d.messages) })),
  };
}

// Encerramentos por motivo no período (calculado no banco: close_reasons_report).
export async function closeReasons(clientId: string, from: string, to: string) {
  const { data } = await (await createClient()).rpc("close_reasons_report", { target: clientId, date_from: from, date_to: to });
  return ((data ?? []) as { reason: string; total: unknown }[]).map((r) => ({ reason: r.reason, total: Number(r.total) }));
}

