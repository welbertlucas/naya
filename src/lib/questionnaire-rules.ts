import { createHash } from "node:crypto";

// Regras puras do módulo Questionários (sem banco, testáveis). Questionário = modelo reutilizável com VERSÕES: cada versão publicada é
// congelada (perguntas + texto de aceite); a resposta fica ligada à versão exata que a pessoa viu.

export const QUESTION_TYPES = [
  { key: "texto_curto", label: "Texto curto", needsOptions: false },
  { key: "texto_longo", label: "Texto longo", needsOptions: false },
  { key: "escolha_unica", label: "Escolha única", needsOptions: true },
  { key: "multipla_escolha", label: "Múltipla escolha", needsOptions: true },
  { key: "sim_nao", label: "Sim ou não", needsOptions: false },
  { key: "numero", label: "Número", needsOptions: false },
  { key: "data", label: "Data", needsOptions: false },
  { key: "escala_1_5", label: "Escala de 1 a 5", needsOptions: false },
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number]["key"];
export const isQuestionType = (v: unknown): v is QuestionType => QUESTION_TYPES.some((t) => t.key === v);
export const questionTypeLabel = (t: string) => QUESTION_TYPES.find((x) => x.key === t)?.label ?? t;
export const needsOptions = (t: string) => !!QUESTION_TYPES.find((x) => x.key === t)?.needsOptions;

export type Question = { key: string; type: QuestionType; text: string; description: string; options: string[]; required: boolean };
export const LIMITS = { questions: 60, text: 300, description: 300, option: 80, options: 12, title: 160, intro: 1000, thanks: 300, acceptance: 3000, name: 120, about: 500 } as const;

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\r/g, "").trim().slice(0, n) : "");

// Limpa o que veio do editor (JSON do navegador, nunca confiável): tipos válidos, textos cortados, opções únicas, chaves únicas.
export function normalizeQuestions(raw: unknown): Question[] {
  const list = Array.isArray(raw) ? raw.slice(0, LIMITS.questions) : [];
  const seen = new Set<string>();
  const out: Question[] = [];
  for (const item of list) {
    const q = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (!isQuestionType(q.type)) continue;
    let key = typeof q.key === "string" && /^[a-z0-9-]{1,40}$/.test(q.key) ? q.key : "";
    if (!key || seen.has(key)) key = `p${out.length + 1}-${Math.random().toString(36).slice(2, 8)}`;
    seen.add(key);
    const options = needsOptions(q.type)
      ? [...new Set((Array.isArray(q.options) ? q.options : []).map((o) => clip(o, LIMITS.option)).filter(Boolean))].slice(0, LIMITS.options)
      : [];
    out.push({ key, type: q.type, text: clip(q.text, LIMITS.text), description: clip(q.description, LIMITS.description), options, required: q.required === true });
  }
  return out;
}

// O rascunho é igual à versão publicada atual? (Publicar sem mudar nada só criaria uma versão idêntica.)
export type VersionContent = { title: string; intro: string | null; thank_you_text: string; questions: unknown; acceptance_required: boolean; acceptance_text: string | null };
export function sameContent(a: VersionContent, b: VersionContent): boolean {
  const norm = (v: VersionContent) => JSON.stringify([v.title.trim(), (v.intro ?? "").trim(), v.thank_you_text.trim(), v.acceptance_required, v.acceptance_required ? (v.acceptance_text ?? "").trim() : "",
    normalizeQuestions(v.questions).map((q) => [q.key, q.type, q.text, q.description, q.options, q.required])]);
  return norm(a) === norm(b);
}

// Erros que impedem PUBLICAR (rascunho pode ficar incompleto). null = pode publicar.
export function publishError(v: { title: string; questions: Question[]; acceptanceRequired: boolean; acceptanceText: string }): string | null {
  if (!v.title.trim()) return "Dê um título ao questionário (é o que a pessoa vê no topo).";
  if (v.questions.length === 0) return "Adicione pelo menos uma pergunta antes de publicar.";
  for (const [i, q] of v.questions.entries()) {
    if (!q.text) return `A pergunta ${i + 1} está sem texto.`;
    if (needsOptions(q.type) && q.options.length < 2) return `A pergunta ${i + 1} precisa de pelo menos 2 opções.`;
  }
  if (v.acceptanceRequired && !v.acceptanceText.trim()) return "Escreva o texto do aceite ou desmarque “aceite obrigatório”.";
  return null;
}

export type AnswerValue = { text: string } | { option: string } | { options: string[] } | { bool: boolean } | { number: number } | { date: string } | { score: number };

// Valida e converte a resposta de UMA pergunta. value null = sem resposta (só vale se não for obrigatória).
export function validateAnswer(q: Pick<Question, "type" | "required" | "options">, raw: string | string[] | null | undefined): { ok: true; value: AnswerValue | null } | { ok: false } {
  const empty = raw == null || (Array.isArray(raw) ? raw.length === 0 : String(raw).trim() === "");
  if (empty) return q.required ? { ok: false } : { ok: true, value: null };
  switch (q.type) {
    case "texto_curto": { const t = String(raw).trim(); return t.length <= 200 ? { ok: true, value: { text: t } } : { ok: false }; }
    case "texto_longo": { const t = String(raw).trim(); return t.length <= 3000 ? { ok: true, value: { text: t } } : { ok: false }; }
    case "escolha_unica": return q.options.includes(String(raw)) ? { ok: true, value: { option: String(raw) } } : { ok: false };
    case "multipla_escolha": {
      const picked = [...new Set((Array.isArray(raw) ? raw : [raw]).map(String))];
      return picked.every((o) => q.options.includes(o)) ? { ok: true, value: { options: picked } } : { ok: false };
    }
    case "sim_nao": return raw === "sim" || raw === "nao" ? { ok: true, value: { bool: raw === "sim" } } : { ok: false };
    case "numero": { const n = Number(String(raw).replace(",", ".")); return Number.isFinite(n) && Math.abs(n) < 1e9 ? { ok: true, value: { number: n } } : { ok: false }; }
    case "data": { const d = String(raw); return /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) ? { ok: true, value: { date: d } } : { ok: false }; }
    case "escala_1_5": { const n = Number(raw); return Number.isInteger(n) && n >= 1 && n <= 5 ? { ok: true, value: { score: n } } : { ok: false }; }
  }
}

// Um valor gravado vira texto legível (tela de respostas).
export function answerLabel(v: unknown): string {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.text === "string") return o.text;
  if (typeof o.option === "string") return o.option;
  if (Array.isArray(o.options)) return o.options.join(", ");
  if (typeof o.bool === "boolean") return o.bool ? "Sim" : "Não";
  if (typeof o.number === "number") return String(o.number);
  if (typeof o.date === "string") return o.date.split("-").reverse().join("/");
  if (typeof o.score === "number") return `${o.score} de 5`;
  return "";
}

// Aceite ----------------------------------------------------------------------------------------------------------
// Texto de exemplo, editável: NÃO é um documento jurídico da Naya e não vale como garantia para nenhuma finalidade.
export const SAMPLE_ACCEPTANCE_TEXT =
  "Declaro que as informações fornecidas são verdadeiras, completas e atuais, responsabilizando-me pela comunicação de alterações e pela veracidade das informações prestadas.";
export const LEGAL_REVIEW_NOTE = "Recomendamos que o texto do aceite e o uso das respostas sejam revisados por um profissional jurídico, principalmente quando o questionário envolver dados de saúde.";
export const acceptanceHash = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

// Envio ----------------------------------------------------------------------------------------------------------
// O questionário sempre vai para UM contato que já existe no cadastro; quem escolhe o canal é quem envia. Hoje um envio por vez (o
// seletor de contatos já aceita vários, para o envio em massa futuro; a ação só processa MAX_RECIPIENTS).
export type Via = "whatsapp" | "email" | "link";
export const VIAS: { key: Via; label: string }[] = [{ key: "whatsapp", label: "WhatsApp" }, { key: "email", label: "E-mail" }, { key: "link", label: "Copiar link" }];
export const isVia = (v: unknown): v is Via => v === "whatsapp" || v === "email" || v === "link";
export const MAX_RECIPIENTS = 1;

// Por que o canal não serve para este contato (null = serve). Copiar o link sempre serve.
export function viaProblem(via: Via, c: { email: string | null; optedOut: boolean; hasWhatsapp: boolean }): string | null {
  if (via === "link") return null;
  if (c.optedOut) return "O contato pediu para não receber mensagens. Copie o link e combine outra forma de envio.";
  if (via === "email" && !c.email) return "Este contato não tem e-mail cadastrado.";
  if (via === "whatsapp" && !c.hasWhatsapp) return "Este contato não tem uma conversa no WhatsApp conectado.";
  return null;
}

// Link individual: a atribuição (contato + questionário + versão) decide se ainda aceita resposta.
export type AssignmentGate = { status: string; expiresAt: string | null };
export function assignmentState(a: AssignmentGate, now: Date): "aberta" | "respondida" | "indisponivel" {
  if (a.status === "respondido") return "respondida";
  if (a.status === "cancelado" || a.status === "expirado") return "indisponivel";
  if (a.expiresAt && Date.parse(a.expiresAt) <= now.getTime()) return "indisponivel";
  return "aberta";
}

export type Gate = { status: string; currentVersionId: string | null };
export const acceptsAnswers = (q: Gate) => q.status === "ativo" && !!q.currentVersionId;

// Freio contra enchente no link público (robô): respostas recebidas por um mesmo questionário nos últimos 10 minutos.
// (O IP só é guardado no registro de aceite; por isso o freio não depende dele.)
export const PUBLIC_FLOOD_PER_10_MIN = 60;
export const floodedQuestionnaire = (recent: number) => recent >= PUBLIC_FLOOD_PER_10_MIN;
