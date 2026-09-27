import "server-only";
import { createClient } from "@/lib/supabase/server";

// Camada fina de métricas: só chama as funções do banco (fonte única, ver docs/METRICAS.md) e formata.

export type Summary = {
  conversations: number; ai_only: number; ai_only_rate: number | null; handoffs: number; new_contacts: number;
  booked: number; attended: number; no_show: number; canceled: number; attendance_rate: number | null;
  sales: number; revenue: number; ticket: number | null; nps: number | null; nps_responses: number;
  by_channel: { channel: string; conversations: number }[];
};
export type AdReturn = { ad_id: string; name: string; contacts: number; booked: number; sales: number; revenue: number };
export type Waiting = { conversation_id: string; contact_id: string; contact_name: string; channel: string; since: string; last_text: string };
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
  };
}

export async function panelCompare(clientId: string, from: string, to: string) {
  const { data, error } = await (await createClient()).rpc("panel_compare", { target: clientId, date_from: from, date_to: to });
  if (error) throw error;
  const r = data as { current: Record<string, unknown>; previous: Record<string, unknown> };
  return { current: toSummary(r.current), previous: toSummary(r.previous) };
}

export async function panelSummary(clientId: string, from: string, to: string) {
  const { data, error } = await (await createClient()).rpc("panel_summary", { target: clientId, date_from: from, date_to: to });
  if (error) throw error;
  return toSummary(data as Record<string, unknown>);
}

export async function adsReturn(clientId: string, from: string, to: string): Promise<AdReturn[]> {
  const { data } = await (await createClient()).rpc("ads_return", { target: clientId, date_from: from, date_to: to });
  return ((data ?? []) as AdReturn[]).map((a) => ({ ...a, contacts: Number(a.contacts), booked: Number(a.booked), sales: Number(a.sales), revenue: Number(a.revenue) }));
}

export async function waitingReply(clientId: string): Promise<Waiting[]> {
  const { data } = await (await createClient()).rpc("waiting_reply", { target: clientId });
  return (data ?? []) as Waiting[];
}

export async function talkToday(clientId: string): Promise<TalkItem[]> {
  const { data } = await (await createClient()).rpc("talk_today", { target: clientId });
  return ((data ?? []) as TalkItem[]).sort((a, b) => a.priority - b.priority);
}

export async function brainMaturity(clientId: string): Promise<Maturity> {
  const { data } = await (await createClient()).rpc("brain_maturity", { target: clientId });
  return data as Maturity;
}

// Variação entre dois números já calculados pelo banco (só para exibir a seta e o percentual).
export function change(current: number | null, previous: number | null) {
  if (current === null || previous === null) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return (current - previous) / previous;
}

export type ContactSummary = { visits: number; no_shows: number; sales: number; revenue: number; ticket: number | null; last_visit: string | null; next_appointment: string | null; last_nps: number | null };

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
  google: { eligible: number; asked: number; clicked: number };
};

export async function npsReport(clientId: string, from: string, to: string): Promise<NpsReport> {
  const { data, error } = await (await createClient()).rpc("nps_report", { target: clientId, date_from: from, date_to: to });
  if (error) throw error;
  const r = data as NpsReport;
  return { ...r, avg: num(r.avg), response_rate: num(r.response_rate), nps: num(r.nps), promoters_rate: num(r.promoters_rate), passives_rate: num(r.passives_rate), detractors_rate: num(r.detractors_rate) };
}
