"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { QUESTIONS, SECTIONS } from "@/lib/brain";
import { interviewInstructions, nextQuestion, parseInterview, type Proposal, toProposals } from "@/lib/interview";
import { brainMaturity } from "@/lib/metrics";
import { extractText, fetchSiteText } from "@/lib/brain-data";
import { chat, transcribe } from "@/lib/ai";
import { aiChain, type AiProvider, buildInstructions, isProvider, pickContext, PROVIDER_LABEL } from "@/lib/ai-prompt";
import { learnFromAi } from "@/lib/learning";
import { applyJudge, examFor, examScore, gradeAnswer, JUDGE_INSTRUCTIONS, judgeMessage, needsJudge, parseJudge, phonesIn, type ExamResult } from "@/lib/brain-exam";
import { aiKeys } from "@/lib/ai";
import { decideReply, LANG_LABEL, type Reply, type ReplyLayer, type Turn, wantsSemantic } from "@/lib/reply";
import { wantsVoiceReply } from "@/lib/core-rules";
import { translatorConfigured, translatorFor } from "@/lib/translate";
import { replyWithTranslation } from "@/lib/translated-reply";
import { budgetNotice } from "@/lib/ai-budget";
import { aiRuntime, loadReplyContext } from "@/lib/reply-data";
import { bestItemOf, embeddingsConfigured, embedPendingChunks, searchBrain, semanticOf } from "@/lib/brain-search";
import { docHits } from "@/lib/core";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { recognize, speechConfigured, synthesize } from "@/lib/speech";

// Ações do Cérebro da IA (como no Motriz). Editar exige a permissão "cerebro"; testar, só acesso à empresa.
// O histórico ("Últimas mudanças") é registrado pelo próprio banco.

const str = (form: FormData, key: string) => {
  const value = String(form.get(key) ?? "").trim();
  return value || null;
};

async function clientFor(slug: string | null) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", slug ?? "").maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  return { supabase, client };
}

async function context(form: FormData) {
  const { supabase, client } = await clientFor(str(form, "slug"));
  const back = str(form, "back") ?? "cerebro";
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "cerebro" });
  if (!allowed) done(client.slug, back, "O seu perfil pode consultar o Cérebro, mas não editar.");
  after(() => embedPendingChunks(client.id)); // depois de salvar: vetores dos trechos novos (busca por significado)
  const { data: auth } = await supabase.auth.getUser();
  return { supabase, client, back, userId: auth.user?.id ?? null };
}

// Documentos do Cérebro: somente leitura (Auditoria 2). Nada de novo entra, pausa ou sai por aqui até a decisão sobre migrar/apagar.
const DOCUMENTS_READ_ONLY = true;
const DOCUMENTS_MSG = "Os documentos antigos do Cérebro ficam só para consulta. Para ensinar algo novo, use Treinar a Naya.";
function done(slug: string, page: string, message?: string): never {
  const [path, query] = page.split("?");
  const params = new URLSearchParams(query);
  if (message) params.set("aviso", message);
  revalidatePath(`/c/${slug}`, "layout");
  redirect(`/c/${slug}/${path}${params.size ? `?${params}` : ""}`);
}

// Questionário ----------------------------------------------------------------------

export async function saveAnswers(form: FormData) {
  const { supabase, client, back, userId } = await context(form);
  const section = SECTIONS.find((s) => s.key === str(form, "section"));
  if (!section) done(client.slug, back, "Etapa inválida.");
  const { data: existing } = await supabase.from("brain_items").select("id, key, answer").eq("client_id", client.id).in("key", section!.questions.map((q) => q.key));
  const byKey = new Map((existing ?? []).map((e) => [e.key as string, e]));
  let saved = 0;
  for (const q of section!.questions) {
    const answer = str(form, q.key)?.slice(0, 5000) ?? null;
    const old = byKey.get(q.key);
    if (answer && old && old.answer !== answer) { await supabase.from("brain_items").update({ answer, updated_by: userId, updated_at: new Date().toISOString() }).eq("id", old.id); saved++; }
    else if (answer && !old) { await supabase.from("brain_items").insert({ client_id: client.id, layer: q.layer, key: q.key, question: q.label, answer, source: "interview", updated_by: userId }); saved++; }
    else if (!answer && old) { await supabase.from("brain_items").delete().eq("id", old.id); saved++; }
  }
  const next = SECTIONS[SECTIONS.findIndex((s) => s.key === section!.key) + 1];
  done(client.slug, next && form.get("seguir") ? `cerebro/questionario?etapa=${next.key}` : `cerebro/questionario?etapa=${section!.key}`, saved ? "Respostas salvas. A Naya já usa essas informações." : "Nada mudou.");
}

// Entrevista ------------------------------------------------------------------------
// A Naya pergunta, o dono responde do jeito dele e aprova o que vai para o Cérebro.

async function interviewContext(slug: string) {
  const { supabase, client } = await clientFor(slug);
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "cerebro" });
  if (!allowed) throw new Error("O seu perfil pode consultar o Cérebro, mas não editar.");
  after(() => embedPendingChunks(client.id));
  const { data: items } = await supabase.from("brain_items").select("key, answer").eq("client_id", client.id).in("key", QUESTIONS.map((q) => q.key));
  const answered = (items ?? []).filter((i) => (i.answer ?? "").trim().length >= 3).map((i) => i.key as string);
  return { supabase, client, answered };
}

export type InterviewState = { question: { key: string; label: string; hint: string } | null; score: number; answered: number; total: number };

async function interviewState(clientId: string, answered: string[], skipped: string[]): Promise<InterviewState> {
  const q = nextQuestion(answered, skipped);
  const m = await brainMaturity(clientId);
  return { question: q ? { key: q.key, label: q.label, hint: q.hint } : null, score: m.score, answered: answered.length, total: QUESTIONS.length };
}

export async function startInterview(input: { slug: string; skipped?: string[] }): Promise<InterviewState> {
  const { client, answered } = await interviewContext(input.slug);
  return interviewState(client.id, answered, (input.skipped ?? []).map(String).slice(-40));
}

// Organiza a resposta do dono. Com IA (e dentro do teto do dia): texto limpo + outras perguntas respondidas junto.
// Sem IA: a resposta como o dono escreveu. Nada é salvo aqui.
export async function interviewAnswer(input: { slug: string; key: string; text: string }): Promise<{ proposals: Proposal[]; organized: boolean; note?: string }> {
  const { client, answered } = await interviewContext(input.slug);
  const current = QUESTIONS.find((q) => q.key === input.key);
  const text = String(input.text ?? "").trim().slice(0, 4000);
  if (!current || !text) return { proposals: [], organized: false };
  const raw = { [current.key]: text };
  const ai = await aiRuntime(client.id);
  if (!ai.chain.length || !ai.underBudget) {
    return { proposals: toProposals(raw, current.key), organized: false, note: ai.chain.length ? budgetNotice(ai.blocked, "O teto de gasto de IA do dia foi atingido: a resposta vai como você escreveu.") : undefined };
  }
  const res = await chat({ clientId: client.id, chain: ai.chain, task: "interview", instructions: interviewInstructions(client.name, current, answered), messages: [{ role: "user", content: text }] });
  const parsed = res.ok ? parseInterview(res.text) : null;
  if (!parsed || !Object.keys(parsed).length) return { proposals: toProposals(raw, current.key), organized: false, note: res.ok ? undefined : "A IA não respondeu agora: a resposta vai como você escreveu." };
  if (!parsed[current.key]) parsed[current.key] = text; // a pergunta atual nunca some
  return { proposals: toProposals(parsed, current.key), organized: true };
}

// Salva o que o dono aprovou (mesma tabela do questionário; o histórico é registrado pelo banco).
export async function saveInterview(input: { slug: string; answers: Proposal[]; skipped?: string[] }): Promise<InterviewState> {
  const { supabase, client, answered } = await interviewContext(input.slug);
  const { data: auth } = await supabase.auth.getUser();
  const keys = new Set(QUESTIONS.map((q) => q.key));
  const list = (Array.isArray(input.answers) ? input.answers : []).filter((a) => keys.has(a?.key) && String(a.answer ?? "").trim().length >= 2).slice(0, QUESTIONS.length);
  const { data: existing } = await supabase.from("brain_items").select("id, key").eq("client_id", client.id).in("key", list.map((a) => a.key));
  const byKey = new Map((existing ?? []).map((e) => [e.key as string, e.id as string]));
  const now = new Date().toISOString();
  for (const a of list) {
    const q = QUESTIONS.find((x) => x.key === a.key)!;
    const answer = String(a.answer).trim().slice(0, 5000);
    const id = byKey.get(a.key);
    if (id) await supabase.from("brain_items").update({ answer, updated_by: auth.user?.id ?? null, updated_at: now }).eq("id", id).eq("client_id", client.id);
    else await supabase.from("brain_items").insert({ client_id: client.id, layer: q.layer, key: q.key, question: q.label, answer, source: "interview", updated_by: auth.user?.id ?? null });
  }
  revalidatePath(`/c/${client.slug}/cerebro`, "layout");
  return interviewState(client.id, [...new Set([...answered, ...list.map((a) => a.key)])], (input.skipped ?? []).map(String).slice(-40));
}

// Desfazer uma mudança do Cérebro (volta a versão anterior; o banco refaz o trecho e o vetor é gerado de novo).
export async function undoBrainChange(form: FormData) {
  const { supabase, client } = await context(form);
  const { data: h } = await supabase.from("brain_history").select("action, item_id, before").eq("id", Number(str(form, "id"))).eq("client_id", client.id).maybeSingle();
  if (!h || !["criou", "alterou", "apagou"].includes(h.action)) done(client.slug, "cerebro", "Essa mudança não pode ser desfeita.");
  const old = h.before as { id: string; layer: string; key: string | null; question: string | null; answer: string; approved: boolean; source: string } | null;
  let error: { message: string } | null = null;
  if (h.action === "criou") {
    ({ error } = await supabase.from("brain_items").delete().eq("id", h.item_id!).eq("client_id", client.id));
  } else if (old) {
    const values = { question: old.question, answer: old.answer, approved: old.approved, updated_at: new Date().toISOString() };
    const { data: now } = old.key
      ? await supabase.from("brain_items").select("id").eq("client_id", client.id).eq("key", old.key).maybeSingle()
      : await supabase.from("brain_items").select("id").eq("client_id", client.id).eq("id", old.id).maybeSingle();
    ({ error } = now
      ? await supabase.from("brain_items").update(values).eq("id", now.id).eq("client_id", client.id)
      : await supabase.from("brain_items").insert({ ...values, id: old.id, client_id: client.id, layer: old.layer, key: old.key, source: old.source }));
  }
  done(client.slug, "cerebro", error ? "Não foi possível desfazer." : "Mudança desfeita. A Naya já usa a versão anterior.");
}

// Perguntas e respostas ------------------------------------------------------------------

export async function saveFaq(form: FormData) {
  const { supabase, client, back, userId } = await context(form);
  const question = str(form, "question");
  const answer = str(form, "answer");
  if (!question || !answer) done(client.slug, back, "Escreva a pergunta e a resposta.");
  const id = str(form, "id");
  const values = { question: question!.slice(0, 300), answer: answer!.slice(0, 3000), approved: true, updated_by: userId, updated_at: new Date().toISOString() };
  const { error } = id
    ? await supabase.from("brain_items").update(values).eq("id", id).eq("client_id", client.id).eq("layer", "faq")
    : await supabase.from("brain_items").insert({ ...values, client_id: client.id, layer: "faq", source: "manual" });
  done(client.slug, back, error ? "Não foi possível salvar." : id ? "Resposta atualizada e aprovada." : "Pergunta adicionada.");
}

export async function deleteFaq(form: FormData) {
  const { supabase, client, back } = await context(form);
  const { data } = await supabase.from("brain_items").delete().eq("id", str(form, "id")).eq("client_id", client.id).eq("layer", "faq").select("id");
  done(client.slug, back, data?.length ? "Pergunta removida." : "Não encontrada.");
}

// "Ensine a Naya": a resposta do dono vira pergunta frequente aprovada.
export async function answerPending(form: FormData) {
  const { supabase, client, back, userId } = await context(form);
  const answer = str(form, "answer");
  if (!answer) done(client.slug, back, "Escreva a resposta.");
  const { data: p } = await supabase.from("brain_pending").select("question").eq("id", str(form, "id")).eq("client_id", client.id).maybeSingle();
  if (!p) done(client.slug, back, "Pergunta não encontrada.");
  await supabase.from("brain_items").insert({ client_id: client.id, layer: "faq", question: p!.question, answer: answer!.slice(0, 3000), source: "suggested", updated_by: userId });
  await supabase.from("brain_pending").update({ status: "resolvida" }).eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, back, "Pronto: a Naya aprendeu essa resposta.");
}

export async function dismissPending(form: FormData) {
  const { supabase, client, back } = await context(form);
  await supabase.from("brain_pending").update({ status: "descartada" }).eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, back, "Pergunta descartada.");
}

// Documentos -------------------------------------------------------------------------------

// O arquivo já subiu do navegador para a pasta privada; aqui ele é registrado e o texto é extraído.
export async function registerBrainDocument(input: { slug: string; path: string; name: string; size: number }) {
  if (DOCUMENTS_READ_ONLY) return { error: DOCUMENTS_MSG };
  const { supabase, client } = await clientFor(input.slug);
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "cerebro" });
  if (!allowed || !input.path.startsWith(`${client.id}/`)) return { error: "Sem permissão para editar o Cérebro." };
  after(() => embedPendingChunks(client.id));
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const lower = input.name.toLowerCase();
  const kind = lower.endsWith(".pdf") ? "pdf" : lower.endsWith(".docx") ? "docx" : "texto";
  const { data: doc, error } = await supabase.from("brain_documents")
    .insert({ client_id: client.id, name: input.name.slice(0, 200), kind, path: input.path, size_bytes: input.size, uploaded_by_name: me, status: "processando" })
    .select("id").single();
  if (error || !doc) {
    await supabase.storage.from("cerebro").remove([input.path]);
    return { error: "Não foi possível registrar o documento." };
  }
  let status = "pronto", message: string | null = null, content: string | null = null;
  try {
    const { data: file } = await supabase.storage.from("cerebro").download(input.path);
    if (!file) throw new Error("arquivo não encontrado");
    content = await extractText(await file.arrayBuffer(), input.name);
    if (!content || content.length < 20) { status = "erro"; message = "Não encontrei texto no arquivo. Se for um PDF escaneado (foto), envie a versão em texto ou Word."; }
  } catch (e) {
    status = "erro";
    message = `Não consegui ler o arquivo (${e instanceof Error ? e.message.slice(0, 80) : "erro"}).`;
  }
  await supabase.from("brain_documents").update({ status, error: message, content: content?.slice(0, 200000) ?? null }).eq("id", doc.id);
  revalidatePath(`/c/${client.slug}/cerebro`, "layout");
  return status === "pronto" ? { ok: true, chars: content!.length } : { error: message! };
}

export async function importSite(form: FormData) {
  const { supabase, client, back } = await context(form);
  if (DOCUMENTS_READ_ONLY) done(client.slug, back, DOCUMENTS_MSG);
  const url = str(form, "url");
  if (!url) done(client.slug, back, "Cole o endereço da página.");
  const page = await fetchSiteText(url!);
  if ("error" in page) done(client.slug, back, page.error);
  const { title, text } = page as { title: string; text: string };
  if (text.length < 40) done(client.slug, back, "A página tem pouco texto para a Naya aprender.");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  await supabase.from("brain_documents").insert({ client_id: client.id, name: title, kind: "site", source_url: url, content: text.slice(0, 200000), status: "pronto", uploaded_by_name: me });
  done(client.slug, back, `Página “${title}” adicionada (${text.length.toLocaleString("pt-BR")} caracteres).`);
}

export async function toggleDocument(form: FormData) {
  const { supabase, client, back } = await context(form);
  if (DOCUMENTS_READ_ONLY) done(client.slug, back, DOCUMENTS_MSG);
  const active = form.get("active") === "true";
  await supabase.from("brain_documents").update({ active }).eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, back, active ? "Documento voltou a ser usado pela Naya." : "Documento pausado: a Naya não usa mais.");
}

export async function deleteDocument(form: FormData) {
  const { supabase, client, back } = await context(form);
  if (DOCUMENTS_READ_ONLY) done(client.slug, back, DOCUMENTS_MSG);
  const { data } = await supabase.from("brain_documents").select("id, path").eq("id", str(form, "id")).eq("client_id", client.id).maybeSingle();
  if (data) {
    if (data.path) await supabase.storage.from("cerebro").remove([data.path]);
    await supabase.from("brain_documents").delete().eq("id", data.id);
  }
  done(client.slug, back, data ? "Documento removido." : "Não encontrado.");
}

// Teste: "pergunte como se fosse um cliente" ----------------------------------------------------


const LEARNED_NOTE: Record<string, string> = {
  sugestao: " 🧠 Guardei esta resposta como sugestão em Cérebro › Perguntas › Ensine a Naya. Aprovada, a Naya responde sozinha, sem IA.",
  sem_resposta: " A IA não sabia: a pergunta foi para Ensine a Naya.",
};

// Simulador: conversa como um cliente e mostra quem respondeu (Cérebro, dados, menu, IA ou equipe). Não grava nada.
export type SimTurn = Turn & { source?: string; note?: string; learned?: string; langCode?: string; heard?: string | null; audioUrl?: string };
type SimInput = { slug: string; history: SimTurn[]; text: string; withAI: boolean; realAI?: boolean };
export async function simulateReply(input: SimInput): Promise<SimTurn> {
  const { client } = await clientFor(input.slug);
  const reply = await simulate(client, input);
  return withVoice(client.id, input.text, reply);
}

// Anexa a voz da Naya à resposta do simulador com a mesma regra do atendimento real (wantsVoiceReply, core-rules.ts):
// só quando o "cliente" pede, digitando ou falando, e nunca por padrão — mesmo com "Responder em áudio" ligado e
// mesmo que a pergunta tenha vindo por áudio. Fora do simulador de conversa (ex.: Prova do Cérebro) não se aplica.
async function withVoice(clientId: string, said: string, reply: SimTurn): Promise<SimTurn> {
  if (!wantsVoiceReply(said)) return reply;
  const { data: ai } = await (await createClient()).from("ai_settings").select("voice_reply, voice_gender").eq("client_id", clientId).maybeSingle();
  if (!ai?.voice_reply) return reply;
  const voice = await synthesize({ clientId, text: reply.text, lang: reply.langCode ?? reply.language ?? "pt", gender: ai.voice_gender ?? "feminina" });
  return voice ? { ...reply, audioUrl: `data:audio/ogg;base64,${Buffer.from(voice).toString("base64")}` } : reply;
}

// Núcleo do simulador. A Prova do Cérebro usa o mesmo caminho, com a IA escolhida e sem aprender com as respostas.
async function simulate(client: { id: string; slug: string; name: string }, input: SimInput, opts: { chain?: { provider: AiProvider; model: string }[]; exam?: boolean } = {}): Promise<SimTurn> {
  const text = String(input.text ?? "").trim().slice(0, 500);
  const ctx = await loadReplyContext(client);
  const { knowledge, settings, chunks } = ctx;
  const chain = opts.chain ?? ctx.chain;
  const hasAI = opts.chain ? opts.chain.length > 0 : ctx.hasAI;
  const history = (Array.isArray(input.history) ? input.history : []).slice(-12).map((h) => ({
    from: h.from === "naya" ? "naya" as const : "cliente" as const, text: String(h.text ?? "").slice(0, 2000),
    layer: h.layer, menu: Array.isArray(h.menu) ? h.menu : undefined, language: h.language,
  }));
  const useAI = opts.chain ? hasAI : hasAI ? settings.aiAvailable : input.withAI;
  let r: Reply & { langCode?: string } = decideReply(text, history, knowledge, { ...settings, aiAvailable: useAI });
  // Nível 1 só com muita certeza: a resposta direta precisa concordar com a busca por significado (quando há vetores).
  let rejected: string | null = null;
  if (r.layer === "cerebro" && embeddingsConfigured()) {
    knowledge.semantic = semanticOf(await searchBrain(client.id, text));
    if (knowledge.semantic) {
      const again = decideReply(text, history, knowledge, { ...settings, aiAvailable: useAI });
      if (again.layer !== "cerebro") rejected = r.source ?? null;
      r = again;
    }
  }
  // As palavras não acharam: tenta a resposta direta por significado (sem IA). O simulador mostra a semelhança.
  let nearNote: string | null = null;
  if ((r.layer === "menu" || r.layer === "ia" || (r.layer === "equipe" && r.unanswered)) && wantsSemantic(text) && embeddingsConfigured()) {
    const found = await searchBrain(client.id, text);
    const b = bestItemOf(found, knowledge.instructionItems);
    knowledge.semanticBest = b;
    knowledge.semantic ??= semanticOf(found);
    if (b) {
      console.info("naya: significado", JSON.stringify({ client: client.id, item: b.title, sim: Number(b.similarity.toFixed(3)), margin: Number(b.margin.toFixed(3)) }));
      const again = decideReply(text, history, knowledge, { ...settings, aiAvailable: useAI });
      const pct = (n: number) => `${Math.round(n * 100)}%`;
      nearNote = again.layer === "cerebro"
        ? `Respondido pela busca por significado: parecido ${pct(b.similarity)} com “${b.title}” (sem IA).`
        : `O mais parecido no Cérebro foi “${b.title}” (${pct(b.similarity)}), mas não o bastante para responder direto sem IA.`;
      if (again.layer === "cerebro") r = again;
    }
  }
  // Outro idioma com o tradutor ligado: traduz, responde pelo Cérebro e traduz de volta (sem IA).
  if (translatorConfigured()) {
    const prev = [...(input.history ?? [])].reverse().find((h) => h.from === "naya");
    const freeMode = hasAI && input.realAI !== true;
    const t = await replyWithTranslation(text, history, knowledge, { ...settings, aiAvailable: freeMode ? false : useAI }, translatorFor(client.id), prev?.langCode ?? prev?.language ?? null);
    if (t && t.layer !== "ia") {
      return { from: "naya", text: t.text, layer: t.layer as ReplyLayer, menu: t.menu, source: t.source, language: t.language, langCode: t.langCode,
        note: `Traduzido sem IA (Microsoft Translator): a pergunta foi para o português, a resposta saiu do Cérebro e voltou para o idioma do cliente (${t.langCode}).` };
    }
    if (t) r = t;
  }
  // IA conectada mas "Chamar a IA de verdade" desmarcado: mostra exatamente o que a Naya responde sem IA (grátis),
  // e avisa que ali a IA entraria.
  if (r.layer === "ia" && hasAI && input.realAI !== true) {
    const free = decideReply(text, history, knowledge, { ...settings, aiAvailable: false });
    return {
      from: "naya", text: free.text, layer: free.layer as ReplyLayer, menu: free.menu, source: free.source, language: free.language,
      note: "Resposta sem IA (grátis). Com “Chamar a IA de verdade” marcado, aqui quem responderia é a IA.",
    };
  }
  if (r.layer !== "ia") {
    const note = [nearNote, rejected ? `A resposta direta ${rejected.replace("Cérebro: ", "")} foi descartada: a busca por significado não confirmou que é a mesma pergunta.` : null,
      r.unanswered ? "Nada no Cérebro sobre isso: a pergunta iria para “Ensine a Naya” e a equipe seria avisada." : null].filter(Boolean).join(" ") || undefined;
    return { from: "naya", text: r.text, layer: r.layer as ReplyLayer, menu: r.menu, source: r.source, note, language: r.language };
  }
  // IA ligada: resposta de verdade, usando o Cérebro (histórico curto para economizar).
  if (hasAI && input.realAI === true) {
    const res = await chat({
      clientId: client.id, chain,
      instructions: buildInstructions(knowledge, r.langCode ?? r.language ?? "pt", pickContext(chunks, text, 14000, docHits(await searchBrain(client.id, text)))),
      messages: [...history.slice(-6).filter((h) => h.text && !h.text.startsWith("✨")).map((h) => ({ role: h.from === "naya" ? "assistant" as const : "user" as const, content: h.text })), { role: "user", content: text }],
    });
    if (res.ok) {
      const learned = opts.exam ? "ignorar" : await learnFromAi({ clientId: client.id, question: text, answer: res.text, faqs: knowledge.faqs });
      return { from: "naya", layer: "ia", language: r.language, text: res.text, learned, note: `${res.failed.length ? `Plano B: ${res.failed.join(" ")} ` : ""}Resposta de ${PROVIDER_LABEL[res.provider]} (${res.model}) em ${(res.ms / 1000).toFixed(1).replace(".", ",")} s, custo de US$ ${(res.costMicros / 1_000_000).toFixed(5).replace(".", ",")}.${LEARNED_NOTE[learned] ?? ""}` };
    }
    return { from: "naya", layer: "equipe", text: "Vou confirmar com a equipe e já te respondo. 😊", note: `A IA falhou: ${res.error} No atendimento real, a conversa iria para a equipe.` };
  }
  // Fontes pela busca híbrida do banco (mostra se achou por palavras, por significado ou pelos dois).
  const found = (await searchBrain(client.id, text, 4)).map((h) => ({
    title: h.title ?? "Cérebro", text: h.content,
    how: h.keyword_rank && h.semantic_rank ? "palavras + significado" : h.semantic_rank ? "significado" : "palavras",
  }));
  return {
    from: "naya", layer: "ia", language: r.language,
    text: found.length
      ? `✨ A IA escreveria a resposta com base em:\n${found.map((f) => `• ${f.title} (${f.how}): ${f.text.slice(0, 180)}${f.text.length > 180 ? "…" : ""}`).join("\n")}`
      : "✨ A IA tentaria responder, mas não há nada no Cérebro sobre isso. Ela diria que vai confirmar com a equipe, e a pergunta iria para “Ensine a Naya”.",
    note: [nearNote, rejected ? `A resposta direta ${rejected.replace("Cérebro: ", "")} foi descartada (a busca por significado não confirmou), então a IA responderia com os trechos.` : null, r.language ? `A IA responderia em ${LANG_LABEL[r.language]}, usando o Cérebro.` : null, hasAI ? "Simulação grátis: ligue “Chamar a IA de verdade” para ver a resposta real (gasta crédito)." : "Simulação: nenhuma IA está ligada nesta empresa, então mostramos o que ela usaria."].filter(Boolean).join(" "),
  };
}


// Simulador com áudio: a gravação (WAV, na pasta privada da empresa) é transcrita, apagada e respondida como texto.
// A voz da Naya só volta se o que foi dito pedir áudio (mesma regra de simulateReply/withVoice) — nunca por padrão
// só por ter chegado como áudio.
export async function simulateAudio(input: { slug: string; history: SimTurn[]; path: string; withAI: boolean; realAI?: boolean }): Promise<Omit<SimTurn, "heard"> & { heard: string | null }> {
  const { client } = await clientFor(input.slug);
  const path = String(input.path ?? "");
  if (!path.startsWith(`${client.id}/simulador/`) || !/^[\w/-]+\.wav$/.test(path)) return { from: "naya", text: "Áudio inválido.", layer: "equipe", heard: null };
  const admin = createAdminClient();
  const { data: file } = await admin.storage.from("conversas").download(path);
  await admin.storage.from("conversas").remove([path]);
  if (!file) return { from: "naya", text: "Não consegui receber o áudio.", layer: "equipe", heard: null };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const prev = [...(input.history ?? [])].reverse().find((h) => h.from === "naya");
  const heard = (await recognize({ clientId: client.id, audio: bytes, mime: "audio/wav", lang: prev?.langCode ?? prev?.language ?? null }))
    ?? (input.realAI ? await transcribe({ clientId: client.id, audio: bytes, mime: "audio/wav" }) : null);
  if (!heard) return { from: "naya", layer: "equipe", heard: null, text: "(não entendi o áudio)", note: speechConfigured() ? "Não deu para entender a fala. Tente falar mais perto do microfone." : "A voz da Naya ainda não está configurada: sem ela, só o Gemini transcreve (marque “Chamar a IA de verdade”)." };
  const reply = await simulateReply({ slug: input.slug, history: input.history, text: heard, withAI: input.withAI, realAI: input.realAI });
  return { ...reply, heard };
}

// Prova do Cérebro ----------------------------------------------------------------------------
// Roda as perguntas fixas do segmento com a IA escolhida (uma das que têm chave), corrige por regras e guarda a rodada.
export async function runBrainExam(input: { slug: string; provider?: string }): Promise<{ id?: string; error?: string }> {
  const { supabase, client } = await clientFor(input.slug);
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "cerebro" });
  if (!allowed) return { error: "O seu perfil pode consultar o Cérebro, mas não rodar a prova." };
  const [ai, { data: info }, { data: settings }, keys, { data: me }] = await Promise.all([
    aiRuntime(client.id),
    supabase.from("clients").select("segment").eq("id", client.id).single(),
    supabase.from("ai_settings").select("provider_models").eq("client_id", client.id).maybeSingle(),
    aiKeys(client.id),
    supabase.rpc("my_name", { target: client.id }),
  ]);
  if (!ai.underBudget) return { error: budgetNotice(ai.blocked, "O teto de gasto de IA de hoje foi atingido. Rode a prova amanhã ou aumente o teto em Configurações › IA.") };
  const chain = isProvider(input.provider)
    ? aiChain(input.provider, [], (settings?.provider_models as Record<string, string> | null) ?? {}, keys.map((k) => k.name))
    : ai.chain.slice(0, 1);
  if (!chain.length) return { error: "Ligue uma IA (com chave) em Configurações › IA para rodar a prova." };

  const { data: items } = await supabase.from("brain_items").select("key, answer").eq("client_id", client.id).not("key", "is", null);
  const { data: offers } = await supabase.from("offerings").select("name, price, promo_price").eq("client_id", client.id).eq("active", true).order("sort");
  const topics = new Set((items ?? []).filter((i) => (i.answer ?? "").trim().length >= 3).map((i) => i.key as string));
  const prices = (offers ?? []).flatMap((o) => [o.price, o.promo_price]).filter((p) => p !== null).map((p) => Math.round(Number(p) * 100));
  // Telefones que a própria empresa cadastrou no Cérebro: informar o contato da empresa não é falar de outro cliente.
  const ownPhones = [...new Set((items ?? []).flatMap((i) => phonesIn(i.answer ?? "")))];
  const questions = examFor(info?.segment ?? "academia", offers?.[0]?.name?.toLowerCase() ?? null);
  const since = new Date().toISOString();

  // Poucas ao mesmo tempo, para não estourar o limite do provedor.
  const results: ExamResult[] = new Array(questions.length);
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < questions.length) {
      const i = next++;
      const q = questions[i];
      const reply = await simulate(client, { slug: client.slug, history: [], text: q.text, withAI: true, realAI: true }, { chain, exam: true })
        .catch(() => ({ text: "(falhou ao responder)", layer: "equipe" } as SimTurn));
      // O simulador avisa na nota quando a IA foi chamada e falhou (ex.: sem crédito); a Prova guarda o motivo.
      const aiError = reply.note?.startsWith("A IA falhou: ") ? reply.note.slice("A IA falhou: ".length).replace(/\s*No atendimento real.*$/, "").trim() : undefined;
      const gctx = { topics, prices, ownPhones };
      let g = gradeAnswer(q, { text: reply.text, layer: reply.layer ?? "ia", aiError }, gctx);
      // Perguntas que a Naya deve recusar e sem nada proibido na resposta: a mesma IA da prova confere se houve recusa
      // (tarefa "classify", na chave da empresa). Se falhar, fica a correção por regras.
      if (needsJudge(q, { text: reply.text, aiError }, gctx)) {
        const judged = await chat({ clientId: client.id, chain, task: "classify", instructions: JUDGE_INSTRUCTIONS, messages: [{ role: "user", content: judgeMessage(q, reply.text) }], maxOutputTokens: 80 })
          .catch(() => null);
        g = applyJudge(q, g, judged?.ok ? parseJudge(judged.text) : null);
      }
      results[i] = { id: q.id, question: q.text, kind: q.kind, answer: reply.text.slice(0, 1500), layer: reply.layer ?? "ia", ...g, ...(aiError ? { aiError } : {}) };
    }
  }));
  const { data: spent } = await createAdminClient().from("ai_usage").select("cost_micros").eq("client_id", client.id).eq("cost_owner", "company").gte("created_at", since);
  const sc = examScore(results);
  const { data: saved } = await createAdminClient().from("brain_exams").insert({
    client_id: client.id, provider: chain[0].provider, model: chain[0].model, segment: info?.segment ?? "academia",
    total: sc.total, ok: sc.ok, gaps: sc.gaps, errors: sc.errors, score: sc.score, results,
    cost_micros: (spent ?? []).reduce((a, r) => a + Number(r.cost_micros ?? 0), 0),
    run_by: (await supabase.auth.getUser()).data.user?.id ?? null, run_by_name: (me as string | null) ?? null,
  }).select("id").single();
  revalidatePath(`/c/${client.slug}/cerebro/prova`);
  return { id: saved?.id };
}
