import "server-only";
import { aiKeys } from "@/lib/ai";
import { aiChain } from "@/lib/ai-prompt";
import { knowledgeChunks, loadBrain } from "@/lib/brain-data";
import { type Knowledge, type Lang, MENU_OPTIONS, type MenuOption, type ReplyMode, type ReplySettings } from "@/lib/reply";
import { budgetBlock, type Spend } from "@/lib/ai-budget";
import { createClient } from "@/lib/supabase/server";
import { moduleAllowed } from "@/lib/module-access-data";
import { todayIso } from "@/lib/booking";
import { bankByKey } from "@/lib/modalities";
import { loadModalities } from "@/lib/modalities-data";
import { loadClassSchedule } from "@/lib/class-schedule-data";
import { isStale, type Session } from "@/lib/class-schedule";
import { describeOpening, type ExceptionRow, type WeeklyRow } from "@/lib/schedule-rules";

// Dados de cada empresa para a ordem das respostas (sempre com as regras de acesso de quem pede).

const MODALITY_ALIASES = (key: string | null) => (key ? bankByKey(key)?.aliases ?? [] : []); // apelidos do banco ("Zumba", "CrossFit") valem para a modalidade que veio dele
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const TOPICS = ["endereco", "horarios", "pagamento", "cancelamento", "convenios", "promocoes", "atraso", "preparo", "contatos", "como_agendar", "garantia"] as const;

// "db": acesso já restrito à empresa (canais, sem ninguém logado); sem ele, a sessão de quem está logado.
// Link de agendamento que a IA pode oferecer: só com o agendamento online ligado E o módulo Agenda permitido para a empresa.
export const bookingUrlFor = (enabled: boolean | null | undefined, agendaOn: boolean, site: string, slug: string) => (enabled && agendaOn && site ? `${site}/agendar/${slug}` : null);

type Db = Awaited<ReturnType<typeof createClient>>;

// Quadro de horários por dia (e as datas especiais dos próximos dias) montado como o horário de funcionamento que a Naya informa. É um dado opcional: qualquer falha de leitura
// (tabela ainda sem migrar, banco indisponível) devolve "sem quadro" e a resposta segue como antes, pelo texto livre do Cérebro.
async function loadOpeningHours(db: Db, clientId: string, today: string): Promise<{ hoursText?: string; hoursUpdatedAt: string | null }> {
  try {
    const [{ data: weeklyData }, { data: exData }] = await Promise.all([
      db.from("business_hours").select("weekday, is_open, open_time, close_time, book_from, book_until, updated_at").eq("client_id", clientId),
      db.from("business_exceptions").select("day, kind, label, open_time, close_time, book_from, book_until").eq("client_id", clientId).gte("day", today),
    ]);
    const weekly: WeeklyRow[] = (weeklyData ?? []).map((r) => ({ weekday: r.weekday, isOpen: r.is_open, open: r.open_time, close: r.close_time, bookFrom: r.book_from, bookUntil: r.book_until }));
    const exceptions: ExceptionRow[] = (exData ?? []).map((e) => ({ day: e.day, kind: e.kind === "horario_especial" ? "horario_especial" : "fechado", label: e.label, open: e.open_time, close: e.close_time, bookFrom: e.book_from, bookUntil: e.book_until }));
    const text = describeOpening({ uniform: { days: [], open: "00:00", close: "00:00" }, weekly, exceptions }, { today }); // só olha os próximos 14 dias das datas especiais
    return { ...(text ? { hoursText: text } : {}), hoursUpdatedAt: (weeklyData ?? []).map((r) => String(r.updated_at ?? "")).filter(Boolean).sort().at(-1) ?? null };
  } catch {
    return { hoursUpdatedAt: null };
  }
}
export async function loadReplyContext(client: { id: string; slug: string; name: string }, db?: Db) {
  const supabase = db ?? await createClient();
  const today = todayIso();
  const [brain, { data: cs }, { data: ai }, { data: spend, error: spendError }, { data: items }, agendaOn, hours, mods, grade] = await Promise.all([
    loadBrain(client.id, supabase),
    supabase.from("client_settings").select("assistant_name, booking_enabled").eq("client_id", client.id).maybeSingle(),
    supabase.from("ai_settings").select("chat_provider, fallback, provider_models, reply_mode, menu_enabled, menu_options, menu_greeting, languages").eq("client_id", client.id).maybeSingle(),
    supabase.rpc("ai_spend_today", { target: client.id }),
    supabase.from("menu_items").select("id, label, answer").eq("client_id", client.id).eq("active", true).order("sort").order("created_at"),
    // Agenda como módulo comercial: com o módulo desligado (enforcement = on) a IA não oferece o link de agendamento.
    moduleAllowed(client.id, "agenda", "reply:booking-url"),
    loadOpeningHours(supabase, client.id, today),
    loadModalities(client.id, supabase), // tolerante: sem a tabela ou com erro, sem modalidades e a Naya responde como antes
    loadClassSchedule(client.id, supabase), // idem para a grade de aulas
  ]);
  const sessionsOf = (modalityId: string): Session[] => grade.sessions.filter((x) => x.modality_id === modalityId && x.active).map((x) => ({ weekday: x.weekday, start: x.start_time, end: x.end_time, instructor: x.instructor }));
  const modalities = mods.rows.filter((m) => m.active).map((m) => ({ ...m, sessions: sessionsOf(m.id) }));
  const classesStale = isStale(grade.confirmedAt);
  const { hoursText, hoursUpdatedAt } = hours;
  const topics: Knowledge["topics"] = {};
  for (const key of TOPICS) { const a = brain.answers.get(key)?.answer?.trim(); if (a) topics[key] = a; }
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const knowledge: Knowledge = {
    company: client.name,
    assistant: cs?.assistant_name ?? "Naya",
    topics,
    ...(hoursText ? { hoursText } : {}),
    ...(modalities.length ? { modalities: modalities.map((m) => ({ name: m.name, aliases: MODALITY_ALIASES(m.bank_key), what_is: m.what_is, purpose: m.purpose, benefits: m.benefits, care_note: m.care_note, sessions: m.sessions })) } : {}),
    ...(modalities.some((m) => m.sessions.length) ? { classesStale } : {}),
    faqs: brain.faqs.filter((f) => f.approved && f.question && f.answer).map((f) => ({ question: f.question, answer: f.answer })),
    offerings: brain.offerings.map((o) => ({
      name: o.name,
      price: o.promo_price !== null && o.price !== null ? `de ${brl(Number(o.price))} por ${brl(Number(o.promo_price))}` : o.price === null ? "sob consulta" : Number(o.price) === 0 ? "gratuito" : brl(Number(o.price)),
    })),
    bookingUrl: bookingUrlFor(cs?.booking_enabled, agendaOn, site, client.slug),
    agendaOff: !agendaOn,
    menuItems: (items ?? []) as { id: string; label: string; answer: string }[],
    instructionItems: brain.instructionIds,
  };
  if (spendError) console.error("ai_spend_today falhou:", spendError.code); // só o código, sem dados da empresa
  const underBudget = budgetBlock(spend as Spend | null, !!spendError) === null;
  const settings: ReplySettings = {
    mode: (ai?.reply_mode as ReplyMode) ?? "cerebro_primeiro",
    menu: ai?.menu_enabled ?? true,
    options: ((ai?.menu_options as string[] | null) ?? Object.keys(MENU_OPTIONS)).filter((o): o is MenuOption => o in MENU_OPTIONS),
    greeting: ai?.menu_greeting ?? null,
    aiAvailable: (ai?.chat_provider ?? "sistema") !== "sistema" && underBudget,
    languages: ((ai?.languages as string[] | null) ?? ["pt"]).filter((l): l is Lang => l === "pt" || l === "en" || l === "es" || l === "outros"),
  };
  return {
    knowledge, settings, chunks: knowledgeChunks(brain, hoursText ? { text: hoursText, updatedAt: hoursUpdatedAt } : undefined, modalities, { confirmedAt: grade.confirmedAt, stale: classesStale }), hasAI: (ai?.chat_provider ?? "sistema") !== "sistema",
    chain: aiChain(ai?.chat_provider, (ai?.fallback as string[] | null) ?? [], (ai?.provider_models as Record<string, string> | null) ?? {}, (await aiKeys(client.id)).map((k) => k.name)),
  };
}

// IA disponível agora para a empresa: IAs com chave na ordem (principal → plano B), dentro do teto do dia,
// e se a barra "Peça para a Naya" pode usar a IA.
export async function aiRuntime(clientId: string, db?: Db) {
  const supabase = db ?? await createClient();
  const [{ data: ai }, { data: spend, error: spendError }, keys] = await Promise.all([
    supabase.from("ai_settings").select("chat_provider, fallback, provider_models, assistant_ai, report_ai, voice_reply, voice_gender").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("ai_spend_today", { target: clientId }),
    aiKeys(clientId),
  ]);
  const blocked = budgetBlock(spend as Spend | null, !!spendError);
  if (spendError) console.error("ai_spend_today falhou:", spendError.code); // só o código, sem dados da empresa
  const underBudget = blocked === null;
  const on = (ai?.chat_provider ?? "sistema") !== "sistema";
  const chain = on ? aiChain(ai?.chat_provider, (ai?.fallback as string[] | null) ?? [], (ai?.provider_models as Record<string, string> | null) ?? {}, keys.map((k) => k.name)) : [];
  return { chain, underBudget, blocked, assistantAI: !!ai?.assistant_ai, reportAI: !!ai?.report_ai, voiceReply: !!ai?.voice_reply, voiceGender: ai?.voice_gender ?? "feminina" };
}

