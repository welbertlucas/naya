import "server-only";
import { aiKeys } from "@/lib/ai";
import { aiChain } from "@/lib/ai-prompt";
import { searchKnowledge } from "@/lib/brain";
import { knowledgeChunks, loadBrain } from "@/lib/brain-data";
import { type Knowledge, type Lang, MENU_OPTIONS, type MenuOption, type ReplyMode, type ReplySettings } from "@/lib/reply";
import { createClient } from "@/lib/supabase/server";

// Dados de cada empresa para a ordem das respostas (sempre com as regras de acesso de quem pede).

const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const TOPICS = ["endereco", "horarios", "pagamento", "cancelamento", "convenios", "promocoes", "atraso", "preparo", "contatos", "como_agendar", "garantia"] as const;

// "db": acesso já restrito à empresa (canais, sem ninguém logado); sem ele, a sessão de quem está logado.
type Db = Awaited<ReturnType<typeof createClient>>;
export async function loadReplyContext(client: { id: string; slug: string; name: string }, db?: Db) {
  const supabase = db ?? await createClient();
  const [brain, { data: cs }, { data: ai }, { data: spend }, { data: items }] = await Promise.all([
    loadBrain(client.id, supabase),
    supabase.from("client_settings").select("assistant_name, booking_enabled").eq("client_id", client.id).maybeSingle(),
    supabase.from("ai_settings").select("chat_provider, fallback, provider_models, reply_mode, menu_enabled, menu_options, menu_greeting, languages").eq("client_id", client.id).maybeSingle(),
    supabase.rpc("ai_spend_today", { target: client.id }),
    supabase.from("menu_items").select("id, label, answer").eq("client_id", client.id).eq("active", true).order("sort").order("created_at"),
  ]);
  const topics: Knowledge["topics"] = {};
  for (const key of TOPICS) { const a = brain.answers.get(key)?.answer?.trim(); if (a) topics[key] = a; }
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const knowledge: Knowledge = {
    company: client.name,
    assistant: cs?.assistant_name ?? "Naya",
    topics,
    faqs: brain.faqs.filter((f) => f.approved && f.question && f.answer).map((f) => ({ question: f.question, answer: f.answer })),
    offerings: brain.offerings.map((o) => ({
      name: o.name,
      price: o.promo_price !== null && o.price !== null ? `de ${brl(Number(o.price))} por ${brl(Number(o.promo_price))}` : o.price === null ? "sob consulta" : Number(o.price) === 0 ? "gratuito" : brl(Number(o.price)),
    })),
    bookingUrl: cs?.booking_enabled && site ? `${site}/agendar/${client.slug}` : null,
    menuItems: (items ?? []) as { id: string; label: string; answer: string }[],
  };
  const s = spend as { cost_micros?: number; budget_cents?: number } | null;
  const underBudget = !s?.budget_cents || Number(s.cost_micros ?? 0) < Number(s.budget_cents) * 10000;
  const settings: ReplySettings = {
    mode: (ai?.reply_mode as ReplyMode) ?? "cerebro_primeiro",
    menu: ai?.menu_enabled ?? true,
    options: ((ai?.menu_options as string[] | null) ?? Object.keys(MENU_OPTIONS)).filter((o): o is MenuOption => o in MENU_OPTIONS),
    greeting: ai?.menu_greeting ?? null,
    aiAvailable: (ai?.chat_provider ?? "sistema") !== "sistema" && underBudget,
    languages: ((ai?.languages as string[] | null) ?? ["pt"]).filter((l): l is Lang => l === "pt" || l === "en" || l === "es" || l === "outros"),
  };
  return {
    knowledge, settings, chunks: knowledgeChunks(brain), hasAI: (ai?.chat_provider ?? "sistema") !== "sistema",
    chain: aiChain(ai?.chat_provider, (ai?.fallback as string[] | null) ?? [], (ai?.provider_models as Record<string, string> | null) ?? {}, (await aiKeys(client.id)).map((k) => k.name)),
  };
}

// IA disponível agora para a empresa: IAs com chave na ordem (principal → plano B), dentro do teto do dia,
// e se a barra "Peça para a Naya" pode usar a IA.
export async function aiRuntime(clientId: string, db?: Db) {
  const supabase = db ?? await createClient();
  const [{ data: ai }, { data: spend }, keys] = await Promise.all([
    supabase.from("ai_settings").select("chat_provider, fallback, provider_models, assistant_ai, report_ai, voice_reply, voice_gender").eq("client_id", clientId).maybeSingle(),
    supabase.rpc("ai_spend_today", { target: clientId }),
    aiKeys(clientId),
  ]);
  const s = spend as { cost_micros?: number; budget_cents?: number } | null;
  const underBudget = !s?.budget_cents || Number(s.cost_micros ?? 0) < Number(s.budget_cents) * 10000;
  const on = (ai?.chat_provider ?? "sistema") !== "sistema";
  const chain = on ? aiChain(ai?.chat_provider, (ai?.fallback as string[] | null) ?? [], (ai?.provider_models as Record<string, string> | null) ?? {}, keys.map((k) => k.name)) : [];
  return { chain, underBudget, assistantAI: !!ai?.assistant_ai, reportAI: !!ai?.report_ai, voiceReply: !!ai?.voice_reply, voiceGender: ai?.voice_gender ?? "feminina" };
}

// Trechos do Cérebro que a IA usaria (a IA de verdade entra quando um provedor estiver ligado).
export function aiSources(chunks: { title: string; text: string }[], text: string) {
  return searchKnowledge(chunks, text, 3);
}
