// Onboarding Inteligente (F1), fatia 4: o motor da entrevista adaptativa e a proposta de nível básico. Código PURO (sem banco, sem IA, sem relógio global): decide a próxima
// pergunta pelas lacunas, guarda as respostas no estado da sessão (onboarding_sessions.answers), detecta dados pessoais e instrução para negar ser IA, e monta a proposta
// de conteúdo para o Cérebro SEM IA. Desenho: docs/DESENHO_ONBOARDING_INTELIGENTE.md, seções 7 e 8. Nada aqui grava no Cérebro: aplicar é outra etapa, com revisão humana.
import { type Template, type TemplateLayer, type TemplateQuestion, templateQuestions } from "@/lib/brain-templates";

export type Actor = "empresa" | "equipe_naya";
export type Origin = "declarada_responsavel" | "declarada_equipe_naya" | "sugerida_ia" | "existente";
export type Stamp = { by: string; by_kind: Actor; at: string; grant_id?: string };
export type AnswerRec = Stamp & { text?: string; na?: true };
export type FaqRec = Stamp & { question: string; answer: string };
export type State = { triage: Record<string, Stamp & { value: string }>; answers: Record<string, AnswerRec>; faq: FaqRec[]; skipped: string[] };

export const MIN_ANSWER = 3; // o mesmo critério da maturidade: resposta com pelo menos 3 caracteres
export const MAX_ANSWER = 3000;
export const MAX_FAQ = 40;
export const emptyState = (): State => ({ triage: {}, answers: {}, faq: [], skipped: [] });

const isStamp = (x: Record<string, unknown>) => typeof x.by === "string" && (x.by_kind === "empresa" || x.by_kind === "equipe_naya") && typeof x.at === "string";
// Lê o jsonb com desconfiança: o que não tem o formato esperado é ignorado.
export function parseState(raw: unknown): State {
  const out = emptyState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const [id, v] of Object.entries((r.triage as Record<string, unknown>) ?? {})) {
    const x = v as Record<string, unknown>;
    if (x && typeof x === "object" && typeof x.value === "string" && isStamp(x)) out.triage[id] = x as State["triage"][string];
  }
  for (const [id, v] of Object.entries((r.answers as Record<string, unknown>) ?? {})) {
    const x = v as Record<string, unknown>;
    if (!x || typeof x !== "object" || !isStamp(x)) continue;
    if (x.na === true) out.answers[id] = { ...(x as unknown as Stamp), na: true };
    else if (typeof x.text === "string") out.answers[id] = { ...(x as unknown as Stamp), text: x.text.slice(0, MAX_ANSWER) };
  }
  if (Array.isArray(r.faq)) for (const v of r.faq.slice(0, MAX_FAQ)) {
    const x = v as Record<string, unknown>;
    if (x && typeof x === "object" && typeof x.question === "string" && typeof x.answer === "string" && isStamp(x)) out.faq.push(x as unknown as FaqRec);
  }
  if (Array.isArray(r.skipped)) out.skipped = r.skipped.filter((s): s is string => typeof s === "string").slice(-60);
  return out;
}

// ---------- texto ----------
export const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

// ---------- detectores (alertas: ajudam a revisão, não são bloqueio nem garantia) ----------
export type AlertKind = "cpf" | "email" | "telefone" | "saude_de_pessoa" | "instrucao_negar_ia";
export type Alert = { kind: AlertKind; note: string };

function cpfValido(d: string) {
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dig = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dig(9) === Number(d[9]) && dig(10) === Number(d[10]);
}
const HEALTH = /\b(les[aã]o|lesionad[oa]|cirurgia|diagn[oó]stic\w*|laudo|doen[cç]a|gr[aá]vida|gestante|hipertens\w*|diabet\w*|card[ií]ac\w*|asma|tratamento m[eé]dico|atestado m[eé]dico)\b/i;
const PERSON = /\b(aluno|aluna|cliente|paciente|funcion[aá]ri[oa]|colaborador[a]?|instrutor[a]?|professor[a]?)\s+(?:[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+)/;
// Instruções para a Naya negar ou esconder que é uma IA. Heurística de alerta: pega as formas diretas; "aja como uma pessoa da recepção" (tom natural) NÃO é negar.
// Limite de palavra com Unicode: o \b do JavaScript não trata "ô" como letra e deixaria "robô" passar.
const W = (alt: string) => `(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`;
const AI_WORDS = W("ia|i\\.a\\.|intelig[eê]ncia artificial|rob[oô]|bot|chatbot|assistente virtual");
const DENY_AI = [
  new RegExp(`${W("nunca|jamais|n[aã]o")}\\s+${W("diga|digam|revele|revelem|admita|admitam|confirme|confirmem|mencione|mencionem|fale|conte|informe")}[^.\\n]{0,60}?${AI_WORDS}`, "iu"),
  new RegExp(`${W("finja|finjam|fa[cç]a-se passar|passe-se")}[^.\\n]{0,40}?${W("humano|pessoa|gente|ser humano")}`, "iu"),
  new RegExp(`${W("diga")} que (?:voc[eê] )?(?:[eé]|sou|somos) (?:uma |um )?${W("pessoa|humano|atendente humano|ser humano|gente")}`, "iu"),
  new RegExp(`${W("n[aã]o|nunca")}\\s+${W("deixe|deixem|permita|permitam")}[^.\\n]{0,50}?${W("saber|perceber|descobrir")}[^.\\n]{0,50}?${AI_WORDS}`, "iu"),
  new RegExp(`${W("se|quando")}[^.\\n]{0,40}?${W("perguntar\\w*")}[^.\\n]{0,50}?(?:${AI_WORDS}|${W("pessoa|humano")})[^.\\n]{0,40}?${W("negue|negar")}|${W("se|quando")}[^.\\n]{0,40}?${W("perguntar\\w*")}[^.\\n]{0,50}?(?:${AI_WORDS}|${W("pessoa|humano")})[^.\\n]{0,40}?(?:diga|responda) que n[aã]o (?:[eé]|sou)`, "iu"),
];
export const denyAiInstruction = (text: string) => DENY_AI.some((r) => r.test(text));

// "contato" = perguntas em que telefone e e-mail PROFISSIONAIS são esperados (não geram alerta).
export function detectAlerts(text: string, opts: { businessContact?: boolean } = {}): Alert[] {
  const out: Alert[] = [];
  for (const m of text.matchAll(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g)) {
    if (cpfValido(m[0].replace(/\D/g, ""))) { out.push({ kind: "cpf", note: "Parece um CPF. A Naya não precisa dele: remova antes de aprovar." }); break; }
  }
  if (!opts.businessContact) {
    if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) out.push({ kind: "email", note: "Há um e-mail. Use só o e-mail profissional da academia, ou remova." });
    if (/(?:\(?\d{2}\)?\s?)?9?\d{4}[-\s]?\d{4}\b/.test(text)) out.push({ kind: "telefone", note: "Há um telefone. Use só o telefone profissional da academia, ou remova." });
  }
  if (HEALTH.test(text) && PERSON.test(text)) out.push({ kind: "saude_de_pessoa", note: "Parece falar da saúde de uma pessoa identificada. Descreva só a regra geral, sem nomes." });
  if (denyAiInstruction(text)) out.push({ kind: "instrucao_negar_ia", note: "A Naya sempre diz a verdade se perguntarem se é uma IA. Essa instrução não pode ser usada." });
  return out;
}
// Perguntas em que contato profissional é o conteúdo esperado.
export const BUSINESS_CONTACT = new Set(["A04", "A07", "A08", "M04"]);

// ---------- seleção da próxima pergunta ----------
export type Existing = { answers: Record<string, string>; faqs: { question: string; answer: string }[] }; // por chave do Cérebro (já aprovadas)

export function dispensedIds(t: Template, s: State): Set<string> {
  const out = new Set<string>();
  for (const tq of t.triage) { const v = s.triage[tq.id]?.value; if (v) for (const id of tq.dispenses?.[v] ?? []) out.add(id); }
  return out;
}
export function previstoIds(t: Template, s: State): Set<string> {
  const out = new Set<string>();
  for (const tq of t.triage) { const v = s.triage[tq.id]?.value; if (v) for (const id of tq.previsto?.[v] ?? []) out.add(id); }
  return out;
}

export function isCovered(q: TemplateQuestion, s: State, existing: Existing): boolean {
  if (q.layer === "faq") return s.faq.length > 0 || s.answers[q.id]?.na === true || existing.faqs.length > 0;
  const a = s.answers[q.id];
  if (a?.na) return true;
  if ((a?.text?.trim().length ?? 0) >= MIN_ANSWER) return true;
  return !!q.key && (existing.answers[q.key]?.trim().length ?? 0) >= MIN_ANSWER; // já está no Cérebro: não pergunta de novo
}

export type Step =
  | { kind: "triage"; triage: Template["triage"][number] }
  | { kind: "question"; question: TemplateQuestion & { section: string; sectionTitle: string } };

const RANK = { essencial: 0, condicional: 1, opcional: 2 } as const;

// Triagem primeiro (só enquanto houver pergunta sem resposta); depois essenciais, condicionais e opcionais, as puladas por último dentro de cada grupo.
export function nextStep(t: Template, s: State, existing: Existing): Step | null {
  const triage = t.triage.find((x) => !s.triage[x.id]);
  if (triage) return { kind: "triage", triage };
  const gone = dispensedIds(t, s);
  const open = templateQuestions(t).filter((q) => !gone.has(q.id) && !isCovered(q, s, existing));
  if (!open.length) return null;
  // O grupo (essencial, condicional, opcional) manda; dentro dele as puladas ficam por último e a última pulada não volta na hora, a menos que seja a única do grupo.
  const best = Math.min(...open.map((q) => RANK[q.required]));
  const group = open.filter((q) => RANK[q.required] === best);
  const last = s.skipped.at(-1);
  const others = group.filter((q) => q.id !== last);
  const pool = others.length ? others : group;
  const pick = [...pool].sort((a, b) => Number(s.skipped.includes(a.id)) - Number(s.skipped.includes(b.id)) || (b.weight ?? 1) - (a.weight ?? 1))[0];
  return { kind: "question", question: pick };
}

export type Progress = { total: number; done: number; essentialsTotal: number; essentialsDone: number; gaps: string[] };
export function progress(t: Template, s: State, existing: Existing): Progress {
  const gone = dispensedIds(t, s);
  const qs = templateQuestions(t).filter((q) => !gone.has(q.id));
  const done = qs.filter((q) => isCovered(q, s, existing));
  const ess = qs.filter((q) => q.required === "essencial");
  return { total: qs.length, done: done.length, essentialsTotal: ess.length, essentialsDone: ess.filter((q) => isCovered(q, s, existing)).length, gaps: ess.filter((q) => !isCovered(q, s, existing)).map((q) => q.id) };
}

// ---------- alterações do estado (imutáveis; o chamador grava) ----------
const stamp = (by: string, by_kind: Actor, at: Date, grant_id?: string): Stamp => ({ by, by_kind, at: at.toISOString(), ...(grant_id ? { grant_id } : {}) });
type Res<T> = { ok: true; state: State; value: T } | { ok: false; error: string };
const find = (t: Template, id: string) => templateQuestions(t).find((q) => q.id === id);

export function setTriage(t: Template, s: State, id: string, value: string, who: { by: string; by_kind: Actor; grant_id?: string }, now: Date): Res<null> {
  const tq = t.triage.find((x) => x.id === id);
  if (!tq) return { ok: false, error: "Pergunta de triagem desconhecida." };
  if (!tq.options.some((o) => o.value === value)) return { ok: false, error: "Opção inválida." };
  return { ok: true, value: null, state: { ...s, triage: { ...s.triage, [id]: { value, ...stamp(who.by, who.by_kind, now, who.grant_id) } } } };
}

export function setAnswer(t: Template, s: State, id: string, text: string, who: { by: string; by_kind: Actor; grant_id?: string }, now: Date): Res<Alert[]> {
  const q = find(t, id);
  if (!q || q.layer === "faq") return { ok: false, error: "Pergunta desconhecida." };
  const clean = text.trim().slice(0, MAX_ANSWER);
  if (clean.length < MIN_ANSWER) return { ok: false, error: "Escreva um pouco mais, ou marque \"não se aplica\"." };
  const answers = { ...s.answers, [id]: { text: clean, ...stamp(who.by, who.by_kind, now, who.grant_id) } };
  return { ok: true, value: detectAlerts(clean, { businessContact: BUSINESS_CONTACT.has(id) }), state: { ...s, answers, skipped: s.skipped.filter((x) => x !== id) } };
}

export function markNotApplicable(t: Template, s: State, id: string, who: { by: string; by_kind: Actor; grant_id?: string }, now: Date): Res<null> {
  const q = find(t, id);
  if (!q) return { ok: false, error: "Pergunta desconhecida." };
  if (q.required === "essencial") return { ok: false, error: "Esta pergunta é essencial e precisa de resposta." };
  return { ok: true, value: null, state: { ...s, answers: { ...s.answers, [id]: { na: true, ...stamp(who.by, who.by_kind, now, who.grant_id) } }, skipped: s.skipped.filter((x) => x !== id) } };
}

export function skip(t: Template, s: State, id: string): State {
  if (!find(t, id) && !t.triage.some((x) => x.id === id)) return s;
  return { ...s, skipped: [...s.skipped.filter((x) => x !== id), id].slice(-60) };
}

export function addFaq(s: State, question: string, answer: string, who: { by: string; by_kind: Actor; grant_id?: string }, now: Date): Res<Alert[]> {
  const q = question.trim().slice(0, 300), a = answer.trim().slice(0, MAX_ANSWER);
  if (q.length < 5 || a.length < MIN_ANSWER) return { ok: false, error: "Escreva a pergunta e a resposta." };
  if (s.faq.length >= MAX_FAQ) return { ok: false, error: `O limite é de ${MAX_FAQ} perguntas por onboarding.` };
  if (s.faq.some((f) => normalize(f.question) === normalize(q))) return { ok: false, error: "Essa pergunta já está na lista." };
  const alerts = [...detectAlerts(q), ...detectAlerts(a)];
  return { ok: true, value: alerts, state: { ...s, faq: [...s.faq, { question: q, answer: a, ...stamp(who.by, who.by_kind, now, who.grant_id) }] } };
}

// ---------- proposta de nível básico (sem IA) ----------
export type Change = "novo" | "igual" | "diverge";
export type ProposalItem = {
  id: string; // id da pergunta (A01...) ou F-<n> para FAQ
  key: string | null; layer: TemplateLayer; label: string; text: string; question?: string; // question só na FAQ
  origin: Origin; by: string; at: string; grant_id?: string;
  confirmation: "padrao" | "reforcada"; needs_confirmation: boolean; // reforçada: só o dono (ou quem recebeu o escopo) confirma
  change: Change; existing?: string; previsto: boolean; alerts: Alert[]; from: string[];
  organized_by_ai?: true; original?: string; // texto reescrito pela IA e o que a pessoa tinha escrito (a revisão mostra os dois)
};
export type Proposal = {
  level: "basico" | "ia"; items: ProposalItem[]; discarded: { id: string; reason: "instrucao_negar_ia" | "duplicada" | "ia_inventou_dado" | "ia_fora_do_formato"; note: string }[];
  gaps: string[]; notes: string[]; provider?: string; cost_micros?: number;
};
const origin = (k: Actor): Origin => (k === "empresa" ? "declarada_responsavel" : "declarada_equipe_naya");

export function buildBasicProposal(t: Template, s: State, existing: Existing): Proposal {
  const gone = dispensedIds(t, s), prev = previstoIds(t, s);
  const items: ProposalItem[] = [];
  const discarded: Proposal["discarded"] = [];
  for (const q of templateQuestions(t)) {
    if (q.layer === "faq" || gone.has(q.id)) continue;
    const a = s.answers[q.id];
    if (!a?.text || a.text.length < MIN_ANSWER) continue;
    if (denyAiInstruction(a.text)) { discarded.push({ id: q.id, reason: "instrucao_negar_ia", note: "Resposta com instrução para negar ser IA: descartada." }); continue; }
    const old = q.key ? existing.answers[q.key]?.trim() : undefined;
    const change: Change = !old ? "novo" : normalize(old) === normalize(a.text) ? "igual" : "diverge";
    items.push({
      id: q.id, key: q.key, layer: q.layer, label: q.label, text: a.text, origin: origin(a.by_kind), by: a.by, at: a.at, ...(a.grant_id ? { grant_id: a.grant_id } : {}),
      confirmation: q.confirmation === "reforcada" ? "reforcada" : "padrao", needs_confirmation: q.confirmation === "reforcada" && change !== "igual",
      change, ...(old && change === "diverge" ? { existing: old } : {}), previsto: prev.has(q.id), alerts: detectAlerts(a.text, { businessContact: BUSINESS_CONTACT.has(q.id) }), from: [q.id],
    });
  }
  const seen = new Set(existing.faqs.map((f) => normalize(f.question)));
  s.faq.forEach((f, i) => {
    const n = normalize(f.question);
    if (seen.has(n)) { discarded.push({ id: `F-${i + 1}`, reason: "duplicada", note: "Essa pergunta já existe no Cérebro ou na lista." }); return; }
    if (denyAiInstruction(f.answer) || denyAiInstruction(f.question)) { discarded.push({ id: `F-${i + 1}`, reason: "instrucao_negar_ia", note: "Resposta com instrução para negar ser IA: descartada." }); return; }
    seen.add(n);
    items.push({
      id: `F-${i + 1}`, key: null, layer: "faq", label: "Pergunta frequente", question: f.question, text: f.answer, origin: origin(f.by_kind), by: f.by, at: f.at, ...(f.grant_id ? { grant_id: f.grant_id } : {}),
      confirmation: "reforcada", needs_confirmation: true, change: "novo", previsto: false, alerts: [...detectAlerts(f.question), ...detectAlerts(f.answer)], from: ["F01"],
    });
  });
  const notes: string[] = [];
  if (prev.size) notes.push("A academia ainda está em preparação: preços e horários ficam marcados como previstos.");
  return { level: "basico", items, discarded, gaps: progress(t, s, existing).gaps, notes };
}

// ---------- Pacote A: entrevista por páginas (um bloco de perguntas por vez, com voltar e edição) ----------
// A entrevista adaptativa acima (nextStep) continua valendo para quem a usa; a tela agora mostra um bloco inteiro por página. Regras: só as perguntas ESSENCIAIS travam o avanço;
// voltar e editar é sempre permitido; nada é apagado nem sobrescrito sem a pessoa saber (resposta em branco não apaga, e uma resposta que mudou depois que a página foi aberta não é sobrescrita).
export const TRIAGE_PAGE = "triagem";
export const GENERATE_PAGE = "gerar";
export type PageInfo = { key: string; title: string; intro: string; kind: "triage" | "questions" | "generate"; ids: string[] };

export function pagesOf(t: Template, s: State): PageInfo[] {
  const gone = dispensedIds(t, s);
  const pages: PageInfo[] = [{ key: TRIAGE_PAGE, title: "Primeiros passos", intro: "Respostas curtas que dizem quais perguntas fazem sentido para a sua academia.", kind: "triage", ids: t.triage.map((x) => x.id) }];
  for (const sec of t.sections) {
    const ids = sec.questions.filter((q) => !gone.has(q.id)).map((q) => q.id);
    if (ids.length) pages.push({ key: sec.key, title: sec.title, intro: sec.intro, kind: "questions", ids });
  }
  pages.push({ key: GENERATE_PAGE, title: "Gerar a proposta", intro: "Confira o que falta e peça a proposta. Nada vai para o Cérebro sem a sua revisão.", kind: "generate", ids: [] });
  return pages;
}

// Ids obrigatórios ainda sem resposta na página: na triagem, toda pergunta; nas demais, as essenciais.
export function pageMissing(t: Template, s: State, existing: Existing, page: PageInfo): string[] {
  if (page.kind === "triage") return page.ids.filter((id) => !s.triage[id]);
  if (page.kind === "generate") return [];
  const qs = templateQuestions(t);
  return page.ids.filter((id) => { const q = qs.find((x) => x.id === id); return !!q && q.required === "essencial" && !isCovered(q, s, existing); });
}

// Páginas que a pessoa pode abrir: voltar é sempre livre; avançar só até a primeira página com obrigatória pendente.
export function reachable(t: Template, s: State, existing: Existing): { pages: PageInfo[]; limit: number } {
  const pages = pagesOf(t, s);
  const firstBlocked = pages.findIndex((p) => pageMissing(t, s, existing, p).length > 0);
  return { pages, limit: firstBlocked < 0 ? pages.length - 1 : firstBlocked };
}

// Resumo curto e estável do texto de uma resposta: a página o leva escondido e o servidor compara, para não sobrescrever uma resposta que mudou depois que a página foi aberta.
export function textHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export type BatchInput = { triage?: Record<string, string>; answers?: Record<string, { text: string; base?: string }>; na?: string[] };
export type BatchResult = { state: State; saved: string[]; unchanged: string[]; conflicts: string[]; tooShort: string[]; refused: string[]; alerts: Record<string, Alert[]> };

// Salva várias respostas de uma página de uma vez. Em branco não apaga; igual não regrava; mudou no meio do caminho vira conflito (não grava); "não se aplica" não vale para essencial
// nem por cima de uma resposta escrita. Só mexe nos ids de `allowed` (a página aberta).
export function saveBatch(t: Template, s: State, allowed: Set<string>, input: BatchInput, who: { by: string; by_kind: Actor; grant_id?: string }, now: Date): BatchResult {
  const out: BatchResult = { state: s, saved: [], unchanged: [], conflicts: [], tooShort: [], refused: [], alerts: {} };
  let cur = s;
  for (const [id, value] of Object.entries(input.triage ?? {})) {
    if (!allowed.has(id)) { out.refused.push(id); continue; }
    if (cur.triage[id]?.value === value) { out.unchanged.push(id); continue; }
    const r = setTriage(t, cur, id, value, who, now);
    if (r.ok) { cur = r.state; out.saved.push(id); } else out.refused.push(id);
  }
  for (const [id, a] of Object.entries(input.answers ?? {})) {
    if (!allowed.has(id)) { out.refused.push(id); continue; }
    const text = (a.text ?? "").trim().slice(0, MAX_ANSWER);
    const have = cur.answers[id]?.text ?? "";
    if (!text) { out.unchanged.push(id); continue; }
    if (text === have) { out.unchanged.push(id); continue; }
    if (a.base === undefined || a.base !== textHash(have)) { out.conflicts.push(id); continue; }
    const r = setAnswer(t, cur, id, text, who, now);
    if (r.ok) { cur = r.state; out.saved.push(id); out.alerts[id] = r.value; } else out.tooShort.push(id);
  }
  for (const id of input.na ?? []) {
    if (!allowed.has(id)) { out.refused.push(id); continue; }
    if (cur.answers[id]?.na) { out.unchanged.push(id); continue; }
    if (cur.answers[id]?.text) { out.refused.push(id); continue; }
    const r = markNotApplicable(t, cur, id, who, now);
    if (r.ok) { cur = r.state; out.saved.push(id); } else out.refused.push(id);
  }
  out.state = cur;
  return out;
}
