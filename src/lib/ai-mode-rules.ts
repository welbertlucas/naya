// Como a Naya responde (uma escolha só na tela) ↔ os dois campos salvos em ai_settings (reply_mode e chat_provider).
// Sem dependência do servidor, para poder testar. Não há coluna para lembrar a última IA principal: ao voltar de
// "Somente Cérebro" a pessoa escolhe a principal de novo.
import { AI_PROVIDERS, type AiProvider, isProvider } from "@/lib/ai-prompt";

export type AnswerMode = "somente_cerebro" | "cerebro_ia" | "ia_todas";
export type ReplyModeValue = "cerebro_primeiro" | "ia_primeiro";
export const ANSWER_MODES: AnswerMode[] = ["somente_cerebro", "cerebro_ia", "ia_todas"];

export const parseAnswerMode = (raw: unknown): AnswerMode | null => (ANSWER_MODES.includes(raw as AnswerMode) ? (raw as AnswerMode) : null);

// O que está salvo vira o modo mostrado. "ia_primeiro" sem IA principal é um estado inválido (o Cérebro nem seria consultado):
// aparece como Somente Cérebro e é corrigido no próximo salvamento.
export function answerModeOf(replyMode: string | null | undefined, chatProvider: string | null | undefined): AnswerMode {
  if (!isProvider(chatProvider)) return "somente_cerebro";
  return replyMode === "ia_primeiro" ? "ia_todas" : "cerebro_ia";
}

export type AiModeInput = {
  mode: AnswerMode | null; // null = envio antigo, sem o campo de modo
  submittedProvider: string | null; // radio "chat_provider" do envio (null = não veio)
  submittedReplyMode: string | null; // campo antigo "reply_mode" (só vem de página antiga)
  fallback: string[]; // plano B marcado no envio
  keys: ReadonlySet<string>; // IAs com chave salva, já contando a chave colada neste envio
  current: { chat_provider: string | null; reply_mode: string | null }; // o que já está salvo
};
export type AiModeResult =
  | { ok: true; chat_provider: AiProvider | "sistema"; reply_mode: ReplyModeValue; fallback: AiProvider[] }
  | { ok: false; error: string };

// O principal nunca é também plano B; o plano B é preservado como veio (inclusive em "Somente Cérebro", só que sem uso).
export const cleanFallback = (main: string, selected: string[]): AiProvider[] => AI_PROVIDERS.filter((p) => p !== main && selected.includes(p));

export const NEEDS_MAIN = "Para usar este modo, escolha uma IA principal que tenha chave salva em “Inteligências artificiais conectadas”. Nada foi alterado, exceto as chaves coladas.";

export function resolveAiMode(i: AiModeInput): AiModeResult {
  if (i.mode === "somente_cerebro") return { ok: true, chat_provider: "sistema", reply_mode: "cerebro_primeiro", fallback: cleanFallback("sistema", i.fallback) };

  if (i.mode === "cerebro_ia" || i.mode === "ia_todas") {
    if (!isProvider(i.submittedProvider) || !i.keys.has(i.submittedProvider)) return { ok: false, error: NEEDS_MAIN };
    return { ok: true, chat_provider: i.submittedProvider, reply_mode: i.mode === "ia_todas" ? "ia_primeiro" : "cerebro_primeiro", fallback: cleanFallback(i.submittedProvider, i.fallback) };
  }

  // Envio antigo (página em cache, sem o campo de modo): mantém o comportamento de antes, sem criar estado inválido.
  // Radio ausente = mantém a IA principal salva; "sistema" explícito desliga.
  const provider: AiProvider | "sistema" = isProvider(i.submittedProvider) ? i.submittedProvider
    : i.submittedProvider === "sistema" ? "sistema"
    : isProvider(i.current.chat_provider) ? i.current.chat_provider : "sistema";
  const wanted = i.submittedReplyMode ?? i.current.reply_mode;
  return { ok: true, chat_provider: provider, reply_mode: provider !== "sistema" && wanted === "ia_primeiro" ? "ia_primeiro" : "cerebro_primeiro", fallback: cleanFallback(provider, i.fallback) };
}
