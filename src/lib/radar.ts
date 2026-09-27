import "server-only";
import { createClient } from "@/lib/supabase/server";

// Radar: o CRM do Naya (portado do Motriz). Cada lista mostra com quem falar e por quê.
// Os números vêm da visão contact_crm, calculada no banco.

export type CrmRow = {
  id: string;
  name: string | null;
  channel: string;
  assigned_to: string | null;
  tags: string[];
  temperature: "quente" | "morno" | "frio";
  pipeline_stage: string;
  last_event: string | null;
  last_activity: string | null;
  revenue: number;
  purchases: number;
  days_since_activity: number | null;
  days_since_purchase: number | null;
  days_since_attendance: number | null;
  days_to_birthday: number | null;
  next_appointment_at: string | null;
  opt_out: boolean;
  nps_category: "promotor" | "passivo" | "detrator" | null;
  nps_score: number | null;
  nps_response_id: string | null;
  nps_replied_at: string | null;
};

const COLUMNS =
  "id, name, channel, assigned_to, tags, temperature, pipeline_stage, last_event, last_activity, revenue, purchases, days_since_activity, days_since_purchase, days_since_attendance, days_to_birthday, next_appointment_at, opt_out, nps_category, nps_score, nps_response_id, nps_replied_at";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;

export type SmartList = {
  key: string;
  title: string;
  why: string;
  apply: (q: Query) => Query;
  reason: (r: CrmRow) => string;
  template: string;
  order?: [string, boolean];
};

const days = (n: number | null, future: string, today: string, past?: string) =>
  n === null ? "" : n === 0 ? today : n > 0 ? future.replace("{n}", String(n)) : (past ?? "").replace("{n}", String(-n));

export const SMART_LISTS: SmartList[] = [
  {
    key: "aniversarios",
    title: "Aniversariantes",
    why: "Próximos 7 dias",
    apply: (q) => q.gte("days_to_birthday", 0).lte("days_to_birthday", 7),
    reason: (r) => days(r.days_to_birthday, "Aniversário em {n} dias", "Aniversário hoje"),
    template: "Feliz aniversário, {primeiro_nome}! Preparamos um presente para você: 10% de desconto em qualquer serviço este mês.",
    order: ["days_to_birthday", true],
  },
  {
    key: "inativos",
    title: "Clientes que não voltaram",
    why: "Compraram e estão há 90 dias ou mais sem comprar",
    apply: (q) => q.gt("purchases", 0).gte("days_since_purchase", 90),
    reason: (r) => `Última compra há ${r.days_since_purchase} dias`,
    template: "Oi {primeiro_nome}, sentimos sua falta! Que tal voltar este mês? Temos horários com condição especial.",
    order: ["days_since_purchase", true],
  },
  {
    key: "sem_resposta",
    title: "Esperando resposta",
    why: "Escreveram nos últimos 7 dias e ninguém respondeu",
    apply: (q) => q.eq("awaiting_reply", true).lte("days_since_activity", 7),
    reason: () => "Mensagem sem resposta",
    template: "Oi {primeiro_nome}! Desculpe a demora. Como posso te ajudar?",
    order: ["last_activity", false],
  },
  {
    key: "quentes",
    title: "Leads quentes para fechar",
    why: "Demonstraram interesse, ainda sem compra",
    apply: (q) => q.eq("temperature", "quente").eq("purchases", 0),
    reason: () => "Interesse recente",
    template: "Oi {primeiro_nome}! Ainda tenho um horário esta semana para você. Quer que eu reserve?",
    order: ["last_activity", false],
  },
  {
    key: "qualificados_parados",
    title: "Qualificados sem agendar",
    why: "Qualificados há 3 dias ou mais",
    apply: (q) => q.eq("pipeline_stage", "qualificado").gte("days_since_activity", 3),
    reason: (r) => `Parado há ${r.days_since_activity} dias`,
    template: "Oi {primeiro_nome}! Ficou alguma dúvida? Posso te mandar os horários disponíveis.",
    order: ["days_since_activity", true],
  },
  {
    key: "faltaram",
    title: "Faltaram e não remarcaram",
    why: "Faltaram e estão sem novo horário",
    apply: (q) => q.eq("last_event", "faltou").is("next_appointment_at", null),
    reason: (r) => `Faltou há ${r.days_since_activity} dias`,
    template: "Oi {primeiro_nome}, sentimos sua falta! Imprevistos acontecem. Quer que eu veja um novo horário?",
    order: ["last_activity", false],
  },
  {
    key: "pos_atendimento",
    title: "Pedir avaliação e indicação",
    why: "Atendidos entre 1 e 3 dias atrás",
    apply: (q) => q.gte("days_since_attendance", 1).lte("days_since_attendance", 3),
    reason: (r) => `Atendido há ${r.days_since_attendance} dias`,
    template: "Oi {primeiro_nome}! Como você está depois do atendimento? Se gostou, uma avaliação no Google ajuda muito a gente.",
    order: ["days_since_attendance", true],
  },
  {
    key: "nps_sem_resposta",
    title: "Avaliações sem resposta",
    why: "Responderam o NPS nos últimos 30 dias e a equipe ainda não respondeu",
    apply: (q) => q.not("nps_response_id", "is", null).is("nps_replied_at", null).gte("nps_answered_at", new Date(Date.now() - 30 * 86400000).toISOString()),
    reason: (r) => (r.nps_score !== null ? `Deu nota ${r.nps_score} e espera retorno` : "Espera retorno"),
    template: "Oi {primeiro_nome}, aqui é {atendente}, da {empresa}. Obrigado por avaliar o nosso atendimento!",
    order: ["last_activity", false],
  },
  {
    key: "detratores",
    title: "Detratores para recuperar",
    why: "Deram nota de 0 a 6 na pesquisa nos últimos 30 dias",
    apply: (q) => q.eq("nps_category", "detrator").gte("nps_answered_at", new Date(Date.now() - 30 * 86400000).toISOString()),
    reason: () => "Nota baixa na pesquisa",
    template: "Oi {primeiro_nome}, aqui é da {empresa}. Vimos sua avaliação e queremos entender o que aconteceu para melhorar. Podemos conversar?",
    order: ["last_activity", false],
  },
  {
    key: "promotores",
    title: "Promotores para pedir indicação",
    why: "Deram nota 9 ou 10 nos últimos 60 dias",
    apply: (q) => q.eq("nps_category", "promotor").gte("nps_answered_at", new Date(Date.now() - 60 * 86400000).toISOString()),
    reason: () => "Nota alta na pesquisa",
    template: "Oi {primeiro_nome}! Que bom que você gostou do atendimento na {empresa}. Se puder indicar alguém, vocês dois ganham 10% no próximo serviço.",
    order: ["last_activity", false],
  },
  {
    key: "melhores",
    title: "Melhores clientes",
    why: "Quem mais comprou",
    apply: (q) => q.gt("revenue", 0),
    reason: (r) => `${r.purchases} compra(s)`,
    template: "Oi {primeiro_nome}! Você é um cliente especial para nós. Temos uma novidade em primeira mão para você.",
    order: ["revenue", false],
  },
];

// Condições dos filtros criados pelo dono.
export type Conditions = {
  pipeline_stage_in?: string[];
  temperature_in?: string[];
  channel_in?: string[];
  tags_any?: string[];
  assigned_to?: string;
  days_since_activity_gte?: number;
  days_since_activity_lte?: number;
  days_since_purchase_gte?: number;
  purchases_gte?: number;
  revenue_gte?: number;
  days_to_birthday_lte?: number;
};

export function applyConditions(q: Query, c: Conditions) {
  if (c.pipeline_stage_in?.length) q = q.in("pipeline_stage", c.pipeline_stage_in);
  if (c.temperature_in?.length) q = q.in("temperature", c.temperature_in);
  if (c.channel_in?.length) q = q.in("channel", c.channel_in);
  if (c.tags_any?.length) q = q.overlaps("tags", c.tags_any);
  if (c.assigned_to) q = q.eq("assigned_to", c.assigned_to);
  if (c.days_since_activity_gte != null) q = q.gte("days_since_activity", c.days_since_activity_gte);
  if (c.days_since_activity_lte != null) q = q.lte("days_since_activity", c.days_since_activity_lte);
  if (c.days_since_purchase_gte != null) q = q.gte("days_since_purchase", c.days_since_purchase_gte);
  if (c.purchases_gte != null) q = q.gte("purchases", c.purchases_gte);
  if (c.revenue_gte != null) q = q.gte("revenue", c.revenue_gte);
  if (c.days_to_birthday_lte != null) q = q.gte("days_to_birthday", 0).lte("days_to_birthday", c.days_to_birthday_lte);
  return q;
}

export function describeConditions(c: Conditions) {
  const parts: string[] = [];
  if (c.pipeline_stage_in?.length) parts.push(`etapa: ${c.pipeline_stage_in.map((s) => PIPELINE[s]?.label ?? s).join(", ")}`);
  if (c.temperature_in?.length) parts.push(`temperatura: ${c.temperature_in.join(", ")}`);
  if (c.channel_in?.length) parts.push(`canal: ${c.channel_in.join(", ")}`);
  if (c.tags_any?.length) parts.push(`etiqueta: ${c.tags_any.join(", ")}`);
  if (c.assigned_to) parts.push(`responsável: ${c.assigned_to}`);
  if (c.days_since_activity_gte != null) parts.push(`sem contato há ${c.days_since_activity_gte}+ dias`);
  if (c.days_since_activity_lte != null) parts.push(`contato nos últimos ${c.days_since_activity_lte} dias`);
  if (c.days_since_purchase_gte != null) parts.push(`sem comprar há ${c.days_since_purchase_gte}+ dias`);
  if (c.purchases_gte != null) parts.push(`${c.purchases_gte}+ compras`);
  if (c.revenue_gte != null) parts.push(`gastou R$ ${c.revenue_gte}+`);
  if (c.days_to_birthday_lte != null) parts.push(`aniversário em até ${c.days_to_birthday_lte} dias`);
  return parts.join(" · ") || "Todos os clientes";
}

export const PIPELINE: Record<string, { label: string; order: number }> = {
  novo: { label: "Novos", order: 1 },
  follow_up: { label: "Em follow-up", order: 2 },
  qualificado: { label: "Qualificados", order: 3 },
  agendado: { label: "Agendados", order: 4 },
  cliente: { label: "Clientes", order: 5 },
  perdido: { label: "Perdidos", order: 6 },
};

// O construtor de consulta vai dentro de um objeto: se fosse devolvido direto por uma função
// async, o JavaScript executaria a consulta antes de aplicarmos os filtros.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

async function base(clientId: string, count = false, db?: Db) {
  const supabase = db ?? (await createClient());
  const q = supabase
    .from("contact_crm")
    .select(count ? "id" : COLUMNS, count ? { count: "exact", head: true } : undefined)
    .eq("client_id", clientId);
  return { q };
}

export async function countList(clientId: string, apply: (q: Query) => Query, db?: Db) {
  const { q } = await base(clientId, true, db);
  const { count } = await apply(q);
  return (count as number | null) ?? 0;
}

export async function listRows(clientId: string, apply: (q: Query) => Query, order: [string, boolean] = ["last_activity", false], limit = 100, db?: Db) {
  const { q } = await base(clientId, false, db);
  const { data } = await apply(q).order(order[0], { ascending: order[1], nullsFirst: false }).limit(limit);
  return ((data ?? []) as CrmRow[]).map((r) => ({ ...r, revenue: Number(r.revenue), purchases: Number(r.purchases) }));
}
