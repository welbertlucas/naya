import "server-only";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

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
  visits: number;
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
  "id, name, channel, assigned_to, tags, temperature, pipeline_stage, last_event, last_activity, visits, days_since_activity, days_since_attendance, days_to_birthday, next_appointment_at, opt_out, nps_category, nps_score, nps_response_id, nps_replied_at";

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
  agenda?: boolean; // só faz sentido com o módulo Agenda (usa comparecimento, falta ou horário marcado)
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
    key: "sumiram",
    agenda: true,
    title: "Clientes que sumiram",
    why: "Vieram antes e estão há 90 dias ou mais sem vir, sem horário marcado",
    apply: (q) => q.gte("days_since_attendance", 90).is("next_appointment_at", null),
    reason: (r) => `Última visita há ${r.days_since_attendance} dias`,
    template: "Oi {primeiro_nome}, sentimos sua falta! Que tal voltar este mês? Temos horários esperando por você.",
    order: ["days_since_attendance", true],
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
    title: "Interessados para agendar",
    why: "Demonstraram interesse e ainda não têm horário marcado",
    apply: (q) => q.eq("temperature", "quente").is("next_appointment_at", null),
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
    agenda: true,
    title: "Faltaram e não remarcaram",
    why: "Faltaram e estão sem novo horário",
    apply: (q) => q.eq("last_event", "faltou").is("next_appointment_at", null),
    reason: (r) => `Faltou há ${r.days_since_activity} dias`,
    template: "Oi {primeiro_nome}, sentimos sua falta! Imprevistos acontecem. Quer que eu veja um novo horário?",
    order: ["last_activity", false],
  },
  {
    key: "pos_atendimento",
    agenda: true,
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
    key: "frequentes",
    title: "Clientes mais frequentes",
    why: "Quem mais veio",
    apply: (q) => q.gt("visits", 0),
    reason: (r) => `${r.visits} ${plural(r.visits, "visita", "visitas")}`,
    template: "Oi {primeiro_nome}! Você é um cliente especial para nós. Temos uma novidade em primeira mão para você.",
    order: ["visits", false],
    agenda: true, // "visitas" vêm dos atendimentos da Agenda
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
  days_since_attendance_gte?: number;
  days_since_attendance_lte?: number;
  visits_gte?: number;
  days_to_birthday_lte?: number;
  created_within_days?: number; // cadastrados nos últimos N dias (M2: era do e-mail marketing, agora é do Radar)
  created_before_days?: number; // cadastrados há mais de N dias
  // Conector EVO (H1): as colunas evo_* da view contact_crm. Só quem tem o conector vê alunos; a de dívida só quem tem campanhas (H2, garantido na view).
  evo_active?: boolean; // aluno ativo (true) ou inativo (false) no EVO
  evo_contract_days_lte?: number; // contrato vence em até N dias (de hoje em diante)
  evo_days_since_access_gte?: number; // sem passagem na catraca há N dias ou mais
  evo_debt?: boolean; // devendo no EVO (está na lista de Cobranças aberta por uma dívida do EVO)
};

const daysAgoIso = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

export function applyConditions(q: Query, c: Conditions) {
  if (c.pipeline_stage_in?.length) q = q.in("pipeline_stage", c.pipeline_stage_in);
  if (c.temperature_in?.length) q = q.in("temperature", c.temperature_in);
  if (c.channel_in?.length) q = q.in("channel", c.channel_in);
  if (c.tags_any?.length) q = q.overlaps("tags", c.tags_any);
  if (c.assigned_to) q = q.eq("assigned_to", c.assigned_to);
  if (c.days_since_activity_gte != null) q = q.gte("days_since_activity", c.days_since_activity_gte);
  if (c.days_since_activity_lte != null) q = q.lte("days_since_activity", c.days_since_activity_lte);
  if (c.days_since_attendance_gte != null) q = q.gte("days_since_attendance", c.days_since_attendance_gte);
  if (c.days_since_attendance_lte != null) q = q.lte("days_since_attendance", c.days_since_attendance_lte);
  if (c.visits_gte != null) q = q.gte("visits", c.visits_gte);
  if (c.days_to_birthday_lte != null) q = q.gte("days_to_birthday", 0).lte("days_to_birthday", c.days_to_birthday_lte);
  if (c.created_within_days != null) q = q.gte("created_at", daysAgoIso(c.created_within_days));
  if (c.created_before_days != null) q = q.lt("created_at", daysAgoIso(c.created_before_days));
  if (c.evo_active != null) q = q.eq("evo_ativo", c.evo_active);
  if (c.evo_contract_days_lte != null) q = q.gte("evo_dias_contrato", 0).lte("evo_dias_contrato", c.evo_contract_days_lte);
  if (c.evo_days_since_access_gte != null) q = q.gte("evo_dias_sem_passagem", c.evo_days_since_access_gte);
  if (c.evo_debt) q = q.eq("evo_devendo", true);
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
  if (c.days_since_attendance_gte != null) parts.push(`sem vir há ${c.days_since_attendance_gte}+ dias`);
  if (c.visits_gte != null) parts.push(`${c.visits_gte}+ visitas`);
  if (c.days_to_birthday_lte != null) parts.push(`aniversário em até ${c.days_to_birthday_lte} dias`);
  if (c.created_within_days != null) parts.push(`cadastrados nos últimos ${c.created_within_days} dias`);
  if (c.created_before_days != null) parts.push(`cadastrados há mais de ${c.created_before_days} dias`);
  if (c.evo_active != null) parts.push(c.evo_active ? "aluno ativo no EVO" : "aluno inativo no EVO");
  if (c.evo_contract_days_lte != null) parts.push(`contrato vence em até ${c.evo_contract_days_lte} dias`);
  if (c.evo_days_since_access_gte != null) parts.push(`sem passagem há ${c.evo_days_since_access_gte}+ dias`);
  if (c.evo_debt) parts.push("devendo no EVO");
  return parts.join(" · ") || "Todos os contatos";
}

// Com a Agenda desligada (módulo) as listas e a etapa do funil que dependem de agendamento ficam de fora.
// Listas que continuam sem a Agenda, mas sem falar de horário marcado nem de agendar.
const TEXTO_SEM_AGENDA: Record<string, Pick<SmartList, "title" | "why" | "template">> = {
  quentes: { title: "Interessados recentes", why: "Demonstraram interesse recentemente", template: "Oi {primeiro_nome}! Vi que você se interessou. Posso te ajudar com alguma dúvida?" },
  qualificados_parados: { title: "Qualificados parados", why: "Qualificados há 3 dias ou mais", template: "Oi {primeiro_nome}! Ficou alguma dúvida? Posso te ajudar com alguma coisa?" },
};
export const smartListsFor = (agendaOff: boolean): SmartList[] =>
  agendaOff ? SMART_LISTS.filter((l) => !l.agenda).map((l) => (TEXTO_SEM_AGENDA[l.key] ? { ...l, ...TEXTO_SEM_AGENDA[l.key] } : l)) : SMART_LISTS;

export const PIPELINE: Record<string, { label: string; order: number }> = {
  novo: { label: "Novos", order: 1 },
  follow_up: { label: "Em follow-up", order: 2 },
  qualificado: { label: "Qualificados", order: 3 },
  agendado: { label: "Agendados", order: 4 },
  cliente: { label: "Clientes", order: 5 },
  perdido: { label: "Perdidos", order: 6 },
};
export const pipelineFor = (agendaOff: boolean): [string, { label: string; order: number }][] =>
  Object.entries(PIPELINE).filter(([key]) => !(agendaOff && key === "agendado"));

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

// `offset` pagina por posição (Funil: "carregar mais"); o desempate por id mantém a ordem estável entre as páginas.
export const PIPELINE_FIRST = 10;
export const PIPELINE_PAGE = 20;
export async function listRows(clientId: string, apply: (q: Query) => Query, order: [string, boolean] = ["last_activity", false], limit = 100, db?: Db, offset = 0) {
  const { q } = await base(clientId, false, db);
  const { data } = await apply(q).order(order[0], { ascending: order[1], nullsFirst: false }).order("id").range(offset, offset + limit - 1);
  return ((data ?? []) as CrmRow[]).map((r) => ({ ...r, visits: Number(r.visits) }));
}

// Agenda desligada (M7): filtro salvo que usa comparecimento, visitas ou a etapa "Agendados" não acha ninguém; a tela avisa em vez de esconder.
// A condição de dívida do EVO é informação financeira: não vale como público de campanha (a cobrança sai só pela tela de Cobranças, decisão G4) e só aparece para quem tem campanhas (H2).
export const conditionsUseDebt = (c: Conditions) => c.evo_debt === true;
export const conditionsUseEvo = (c: Conditions) => c.evo_active != null || c.evo_contract_days_lte != null || c.evo_days_since_access_gte != null || c.evo_debt === true;

export const conditionsNeedAgenda = (c: Conditions) =>
  c.days_since_attendance_gte != null || c.days_since_attendance_lte != null || c.visits_gte != null || !!c.pipeline_stage_in?.includes("agendado");
