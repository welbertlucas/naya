// Confirmação de agendamento pela conversa: a pergunta é mandada pelo agendador (src/lib/automations.ts); aqui
// só a parte de reconhecer o contexto de uma resposta futura. Sem dependência do servidor, para poder testar.

// O que a Naya perguntou por último (guardado em "payload" da mensagem, pelo deliverToChannel do automation.ts).
// numbered: a mensagem enviada trazia mesmo as opções "1, 2 e 3" (ver hasNumberedOptions); só então um "1", "2" ou "3" do cliente vale como resposta a ela.
export type ConfirmacaoAsk = { appointmentId: string; numbered?: true };
export function readConfirmacaoAsk(payload: unknown): ConfirmacaoAsk | null {
  const c = (payload as { confirmacao?: { appointmentId?: unknown; numbered?: unknown } } | null)?.confirmacao;
  if (typeof c?.appointmentId !== "string") return null;
  return c.numbered === true ? { appointmentId: c.appointmentId, numbered: true } : { appointmentId: c.appointmentId };
}

// --- Opções numeradas (texto puro, sem botões: funciona em qualquer canal) ---------------------------------------------------------------------------
// 1 = confirmar, 2 = reagendar, 3 = cancelar. A resposta numerada só é interpretada quando a ÚLTIMA mensagem enviada na conversa é esta pergunta (payload acima)
// E ela realmente mostrava as três opções. Os fluxos de reagendar e cancelar seguem exigindo as confirmações próprias deles.
export type ConfirmacaoChoice = 1 | 2 | 3;
export function numberedChoice(text: string): ConfirmacaoChoice | null {
  const t = text.trim().replace(/^([1-3])\uFE0F?\u20E3/u, "$1"); // "1️⃣" vale como "1"
  const m = /^([123])\s*[.)!\-]*$/.exec(t);
  return m ? (Number(m[1]) as ConfirmacaoChoice) : null;
}
// A mensagem já renderizada mostra as três opções, cada uma no começo de uma linha ("1. Confirmar", "2) Reagendar", "3 - Cancelar", "1️⃣ ...").
export function hasNumberedOptions(text: string): boolean {
  return ([1, 2, 3] as const).every((n) => new RegExp(`(^|\\n)\\s*(?:${n}\\uFE0F?\\u20E3|${n}\\s*[.)\\-–])\\s*\\S`, "u").test(text));
}

// Texto padrão (empresa sem personalização). Variáveis no formato do projeto: {nome_da_variavel} com UMA chave de cada lado.
export const CONFIRMACAO_DEFAULT_TEXT = `Olá, {primeiro_nome}! 💜

Seu horário de {servico} está marcado para {data}, às {hora}.

Como deseja prosseguir?

1. Confirmar agendamento
2. Reagendar
3. Cancelar`;
// Texto que as empresas ganharam automaticamente na criação (migration 20261103000001) e nunca mudaram: conta como "sem personalização".
export const CONFIRMACAO_LEGACY_SEED = "Oi, {primeiro_nome}! Passando para confirmar seu horário de {servico} hoje às {hora} com {profissional}. Você confirma sua presença?";
export const resolveConfirmacaoText = (stored: unknown): string => {
  const t = typeof stored === "string" ? stored.trim() : "";
  return !t || t === CONFIRMACAO_LEGACY_SEED ? CONFIRMACAO_DEFAULT_TEXT : t;
};

// Dados que a mensagem de confirmação pode usar (todos vêm do próprio agendamento ou do cliente) e um exemplo para a prévia.
export const CONFIRMACAO_VARS: Record<string, { label: string; example: string }> = {
  primeiro_nome: { label: "Primeiro nome do cliente", example: "Carla" },
  nome: { label: "Nome completo do cliente", example: "Carla Mendes" },
  servico: { label: "Serviço", example: "Limpeza de pele" },
  profissional: { label: "Profissional", example: "Ana" },
  data: { label: "Data do agendamento", example: "13/10" },
  hora: { label: "Hora do agendamento", example: "12:00" },
  empresa: { label: "Nome da empresa", example: "Studio Exemplo" },
};
export const CONFIRMACAO_MAX_CHARS = 1000;
// null = pode salvar; string = motivo da recusa. Variável que não existe ou chaves duplas ({{nome}}) sairiam literais para o cliente.
export function confirmacaoTextError(text: string): string | null {
  const t = text.trim();
  if (!t) return "Escreva o texto da mensagem.";
  if (t.length > CONFIRMACAO_MAX_CHARS) return `A mensagem tem ${t.length} caracteres; o máximo é ${CONFIRMACAO_MAX_CHARS}.`;
  if (/\{\{|\}\}/.test(t)) return "Use uma chave de cada lado, como {primeiro_nome}, e não duas ({{ }}).";
  const keys = [...t.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
  const unknown = [...new Set(keys.filter((k) => !CONFIRMACAO_VARS[k]))];
  if (unknown.length) return `Esta informação não existe: ${unknown.map((k) => `{${k}}`).join(", ")}. Use: ${Object.keys(CONFIRMACAO_VARS).map((k) => `{${k}}`).join(", ")}.`;
  if (/[{}]/.test(t.replace(/\{[a-z_]+\}/g, ""))) return "Há uma chave { ou } solta no texto. Para inserir uma informação use, por exemplo, {primeiro_nome}.";
  return null;
}
// Prévia com os dados de exemplo (a mensagem real usa os dados do agendamento).
export const confirmacaoPreview = (text: string) => text.replace(/\{([a-z_]+)\}/g, (whole, k: string) => CONFIRMACAO_VARS[k]?.example ?? whole);

import { isConfirm, isDecline } from "@/lib/booking-chat-rules";
import { hasRealName } from "@/lib/lead-rules";

// Atendimento humano em andamento: só uma resposta curta e inequívoca à pergunta de confirmação vira confirmação automática.
// Frases longas, com pergunta ou com recusa ("ok, mas posso mudar o horário?") ficam para o atendente decidir.
const MAX_CONFIRM_WORDS = 4;
const RESSALVA = /\b(mas|porem|nao|remarc\w*|cancel\w*|mud\w*|troc\w*|desmarc\w*)\b/;
export const isPlainConfirm = (text: string) => {
  const t = text.trim();
  const plain = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return t.length > 0 && !t.includes("?") && t.split(/\s+/).length <= MAX_CONFIRM_WORDS && isConfirm(t) && !isDecline(t) && !RESSALVA.test(plain);
};

const CONFIRMED_FALLBACK = "Prontinho, confirmado! ✅ Te esperamos.";

// Resposta ao "Confirmo" na conversa com a IA. Usa só dados do agendamento confirmado (nome, serviço, dia e hora no fuso da empresa);
// sem dado suficiente, mantém o texto padrão de antes. Nada interno (ids, status, canal) entra na mensagem.
export function confirmedReply(i: { name?: string | null; service?: string | null; startsAt?: string | null; timezone?: string | null }): string {
  const when = i.startsAt ? new Date(i.startsAt) : null;
  if (!when || Number.isNaN(when.getTime())) return CONFIRMED_FALLBACK;
  const tz = i.timezone || "America/Sao_Paulo";
  const day = when.toLocaleDateString("pt-BR", { timeZone: tz, day: "2-digit", month: "2-digit" });
  const hour = when.toLocaleTimeString("pt-BR", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  const first = hasRealName(i.name) ? i.name!.trim().split(/\s+/)[0] : null;
  const what = i.service?.trim() ? `Seu horário de ${i.service.trim()}` : "Seu horário";
  return `Prontinho${first ? `, ${first}` : ""}! ${what} em ${day} às ${hour} está confirmado ✅ Te esperamos.`;
}
