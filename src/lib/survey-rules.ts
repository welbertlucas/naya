import { createHash } from "node:crypto";

// Regras puras das Pesquisas (extensão do NPS): tipos de pergunta, validação de texto/opções, janela de
// aceitação de respostas (ativa/prazo/limite) e validação de cada resposta por tipo. Sem IA, sem acesso a
// banco — testado diretamente, como automacoes-rules.ts e daily-summary-rules.ts.

export const QUESTION_TYPES = [
  { key: "nps", label: "NPS (nota de 0 a 10)", needsOptions: false },
  { key: "escala_1_5", label: "Escala de 1 a 5", needsOptions: false },
  { key: "escolha_unica", label: "Escolha única", needsOptions: true },
  { key: "multipla_escolha", label: "Múltiplas respostas", needsOptions: true },
  { key: "sim_nao", label: "Sim ou não", needsOptions: false },
  { key: "texto_aberto", label: "Texto aberto", needsOptions: false },
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number]["key"];
export const isQuestionType = (v: unknown): v is QuestionType => QUESTION_TYPES.some((t) => t.key === v);
export const questionTypeLabel = (t: string) => QUESTION_TYPES.find((x) => x.key === t)?.label ?? t;
export const needsOptions = (t: QuestionType) => !!QUESTION_TYPES.find((x) => x.key === t)?.needsOptions;

export function surveyNameError(name: string): string | null {
  const n = name.trim();
  if (!n) return "Dê um nome para a pesquisa.";
  if (n.length > 120) return "Nome muito longo (máximo 120 caracteres).";
  return null;
}

export function thankYouTextError(text: string): string | null {
  const t = text.trim();
  if (!t) return "Escreva um texto de agradecimento.";
  if (t.length > 300) return "Texto de agradecimento muito longo (máximo 300 caracteres).";
  return null;
}

// Uma opção por linha; remove vazias e duplicadas, limita a 12 (mais do que isso não cabe bem no celular).
export function parseOptions(raw: string): string[] {
  return [...new Set(raw.split("\n").map((l) => l.trim()).filter(Boolean))].slice(0, 12);
}

export function questionError(input: { type: string; text: string; options: string[] }): string | null {
  if (!isQuestionType(input.type)) return "Tipo de pergunta inválido.";
  const text = input.text.trim();
  if (!text) return "Escreva o texto da pergunta.";
  if (text.length > 300) return "Pergunta muito longa (máximo 300 caracteres).";
  if (needsOptions(input.type) && input.options.length < 2) return "Adicione pelo menos 2 opções de resposta.";
  return null;
}

export type SurveyStatus = "rascunho" | "ativa" | "encerrada" | "arquivada";

// Única fonte de verdade de "esta pesquisa aceita resposta agora?" — usada tanto na página pública quanto na
// action que grava a resposta, pra nunca divergir entre o que a tela mostra e o que o servidor aceita. Rascunho
// é tratado igual a encerrada/arquivada (só "ativa" aceita resposta), só muda a frase mostrada pro respondente.
export function acceptsResponses(
  survey: { status: string; expires_at: string | null; max_responses: number | null },
  responseCount: number,
  now: Date = new Date(),
): { ok: true } | { ok: false; reason: string } {
  if (survey.status === "rascunho") return { ok: false, reason: "Esta pesquisa ainda não foi publicada." };
  if (survey.status !== "ativa") return { ok: false, reason: "Esta pesquisa não está mais recebendo respostas." };
  if (survey.expires_at && now.getTime() >= Date.parse(survey.expires_at)) return { ok: false, reason: "O prazo desta pesquisa já encerrou." };
  if (survey.max_responses !== null && responseCount >= survey.max_responses) return { ok: false, reason: "Esta pesquisa já atingiu o limite de respostas." };
  return { ok: true };
}

// Convite/QR/link só podem ser enviados ou considerados "disponíveis ao público" com a pesquisa já publicada —
// mesma regra usada por sendToAudience e pela tela de Compartilhar (link/QR só aparecem com a pesquisa ativa).
export const canDistribute = (status: string) => status === "ativa";

export type AnswerValue = { score: number } | { option: string } | { options: string[] } | { text: string } | { bool: boolean };

// Lê e valida o valor de UMA pergunta a partir do que veio do formulário público. `value: null` quer dizer
// "não respondida" (só é erro se a pergunta for obrigatória). Nunca confia no texto/opções que vêm do form:
// escolha_unica/multipla_escolha só aceitam valores que estejam em q.options.
export function validateAnswer(
  q: { type: QuestionType; required: boolean; options: string[] | null },
  raw: string | string[] | null,
): { ok: true; value: AnswerValue | null } | { ok: false; error: string } {
  const empty = raw === null || raw === "" || (Array.isArray(raw) && raw.length === 0);
  if (empty) return q.required ? { ok: false, error: "Essa pergunta é obrigatória." } : { ok: true, value: null };

  if (q.type === "nps" || q.type === "escala_1_5") {
    const n = Number(Array.isArray(raw) ? raw[0] : raw);
    const [min, max] = q.type === "nps" ? [0, 10] : [1, 5];
    if (!Number.isInteger(n) || n < min || n > max) return { ok: false, error: "Nota inválida." };
    return { ok: true, value: { score: n } };
  }
  if (q.type === "sim_nao") {
    const v = Array.isArray(raw) ? raw[0] : raw;
    if (v !== "true" && v !== "false") return { ok: false, error: "Resposta inválida." };
    return { ok: true, value: { bool: v === "true" } };
  }
  if (q.type === "escolha_unica") {
    const v = Array.isArray(raw) ? raw[0] : raw;
    if (!q.options?.includes(v)) return { ok: false, error: "Opção inválida." };
    return { ok: true, value: { option: v } };
  }
  if (q.type === "multipla_escolha") {
    const list = Array.isArray(raw) ? raw : [raw];
    const options = [...new Set(list)].filter((v) => q.options?.includes(v));
    if (!options.length) return { ok: false, error: "Opção inválida." };
    return { ok: true, value: { options } };
  }
  // texto_aberto
  const text = String(Array.isArray(raw) ? raw[0] : raw).trim().slice(0, 1000);
  if (!text) return q.required ? { ok: false, error: "Essa pergunta é obrigatória." } : { ok: true, value: null };
  return { ok: true, value: { text } };
}

// Chave de deduplicação de resposta anônima: hash do cookie de curta duração + a própria pesquisa, pra um
// mesmo cookie não conseguir travar a pesquisa de outra empresa nem ser revertido ao valor original do cookie.
export function dedupeKey(cookieToken: string, surveyId: string): string {
  return createHash("sha256").update(`${cookieToken}:${surveyId}`).digest("hex");
}

export type SurveyTemplate = {
  key: string;
  label: string;
  questions: { type: QuestionType; text: string; options?: string[]; required?: boolean }[];
};

// Atalhos de criação: só pré-preenchem o criador (sem mecanismo próprio) — o usuário edita tudo livremente depois.
export const SURVEY_TEMPLATES: SurveyTemplate[] = [
  { key: "nps", label: "NPS", questions: [{ type: "nps", text: "De 0 a 10, qual a chance de você nos recomendar para um amigo?", required: true }] },
  {
    key: "satisfacao", label: "Satisfação geral",
    questions: [{ type: "nps", text: "De 0 a 10, como você avalia sua experiência com a gente?", required: true }, { type: "texto_aberto", text: "O que podemos melhorar?" }],
  },
  {
    key: "modalidade", label: "Nova modalidade",
    questions: [{ type: "escolha_unica", text: "Qual modalidade você gostaria que a gente oferecesse?", options: ["Pilates", "Funcional", "Dança", "Outra"] }, { type: "texto_aberto", text: "Quer sugerir outra modalidade?" }],
  },
  {
    key: "horario", label: "Melhor horário",
    questions: [{ type: "escolha_unica", text: "Qual seria o melhor horário para essa aula?", options: ["Manhã", "Tarde", "Noite"], required: true }],
  },
  {
    key: "pos_aula", label: "Pós-aula",
    questions: [{ type: "escala_1_5", text: "De 1 a 5, como você avalia a aula de hoje?", required: true }, { type: "texto_aberto", text: "Quer contar mais alguma coisa?" }],
  },
  {
    key: "infraestrutura", label: "Infraestrutura",
    questions: [{ type: "escala_1_5", text: "De 1 a 5, como você avalia nossa estrutura (vestiários, equipamentos, limpeza)?", required: true }, { type: "texto_aberto", text: "O que podemos melhorar na estrutura?" }],
  },
  {
    key: "cancelamento", label: "Cancelamento",
    questions: [{ type: "escolha_unica", text: "Qual o principal motivo do cancelamento?", options: ["Preço", "Horário", "Atendimento", "Mudança de cidade", "Outro"], required: true }, { type: "texto_aberto", text: "Quer contar mais detalhes?" }],
  },
  {
    key: "renovacao", label: "Intenção de renovação",
    questions: [{ type: "sim_nao", text: "Você pretende renovar seu plano?", required: true }, { type: "texto_aberto", text: "Conte-nos o motivo." }],
  },
];
export const surveyTemplate = (key: string) => SURVEY_TEMPLATES.find((t) => t.key === key) ?? null;

// Automação de NPS que envia uma pesquisa personalizada: só manda se ela estiver ativa e dentro do prazo/limite
// (mesma regra de quem responde). Pura, para testar sem banco.
export function automationSurveyGate(
  survey: { status: string; expires_at: string | null; max_responses: number | null } | null,
  responseCount: number,
  now: Date = new Date(),
): { ok: true } | { ok: false; reason: string } {
  if (!survey) return { ok: false, reason: "A pesquisa escolhida não existe mais." };
  if (!canDistribute(survey.status)) return { ok: false, reason: survey.status === "rascunho" ? "A pesquisa escolhida ainda é um rascunho." : "A pesquisa escolhida não está ativa." };
  const open = acceptsResponses(survey, responseCount, now);
  return open.ok ? open : { ok: false, reason: `A pesquisa escolhida não aceita mais respostas: ${open.reason}` };
}
