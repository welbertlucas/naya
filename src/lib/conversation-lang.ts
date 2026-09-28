// Idioma da conversa (para a equipe): o que a Naya já usou ao responder ou, sem isso, o da última mensagem do cliente.
import { detectLanguage } from "@/lib/reply";

type M = { direction: string; body: string; payload?: { lang_code?: string; language?: string } | null };
const NON_LATIN = /[^\u0000-ɏḀ-ỿ\s\d\p{P}\p{S}]/u;

export function conversationLang(msgs: M[]): string | null {
  const out = [...msgs].reverse().find((m) => m.direction === "out" && (m.payload?.lang_code || m.payload?.language));
  const code = out?.payload?.lang_code ?? out?.payload?.language;
  if (code) return code.toLowerCase().startsWith("pt") ? null : code;
  const last = [...msgs].reverse().find((m) => m.direction === "in" && m.body.trim().length > 3);
  if (!last) return null;
  if (NON_LATIN.test(last.body)) return "auto"; // escrita diferente: o tradutor descobre qual é
  const lang = detectLanguage(last.body);
  return lang === "pt" ? null : lang;
}

export function languageName(code: string) {
  if (code === "auto") return "o idioma do cliente";
  try {
    return new Intl.DisplayNames(["pt-BR"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}
