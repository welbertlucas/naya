// Resposta com tradução (sem IA): pergunta em outro idioma → português → Cérebro → resposta traduzida de volta.
// Não depende do servidor: o tradutor entra como função (nos testes, um tradutor de mentira).
import { clean, decideReply, detectLanguage, type Knowledge, type Lang, type Reply, type ReplySettings, type Turn } from "@/lib/reply";

export type TranslateFn = (texts: string[], to: string, from?: string) => Promise<{ texts: string[]; detected: string | null } | null>;
export type TranslatedReply = Reply & { langCode: string; ptQuestion?: string; ptAnswer?: string };

const PT_HINT = /\b(voce|voces|vc|quanto|onde|obrigad\w*|quero|queria|posso|bom dia|boa tarde|boa noite|ola|oi|nao|sim|tem|fica|qual|como|que|de|para|com|uma?)\b/;
const base = (code: string) => code.toLowerCase().split("-")[0];

// Vale tentar traduzir? en/es liberados pelas palavras; "outros" liberado: texto sem cara de português.
// Letras fora do alfabeto latino (russo, chinês, árabe, japonês…): certamente outro idioma.
const NON_LATIN = /[^\u0000-\u024F\u1E00-\u1EFF\s\d\p{P}\p{S}]/u;

function candidate(text: string, s: ReplySettings, prevLang: string | null) {
  const allowed = s.languages ?? ["pt"];
  if (NON_LATIN.test(text)) return allowed.includes("outros" as Lang) ? { neutral: false } : null;
  const t = clean(text);
  if (/^\d+$/.test(t) || t.length < 2) return prevLang && prevLang !== "pt" ? { neutral: true } : null; // "3" no menu, na conversa em outro idioma
  const lang = detectLanguage(text);
  if (lang !== "pt") return allowed.includes(lang) ? { neutral: false } : null;
  if (allowed.includes("outros" as Lang) && !PT_HINT.test(t) && t.split(" ").length >= 2) return { neutral: false };
  return null;
}

export async function replyWithTranslation(
  text: string, history: Turn[], k: Knowledge, s: ReplySettings, tr: TranslateFn, prevLang: string | null,
): Promise<TranslatedReply | null> {
  if (s.mode === "ia_primeiro" && s.aiAvailable) return null; // quem conversa é a IA, no idioma do cliente
  const c = candidate(text, s, prevLang);
  if (!c) return null;
  // Resposta aprovada no mesmo idioma (inclusive as aprendidas com a IA) vem antes: sem gastar tradução.
  const same = decideReply(text, history, k, { ...s, aiAvailable: false });
  if (same.layer === "cerebro" && same.source?.startsWith("Cérebro: “")) return null;

  let ptText = text, lang = prevLang;
  if (!c.neutral) {
    const q = await tr([text], "pt");
    if (!q?.detected) return null;
    lang = q.detected; // código completo (ex.: zh-Hant), que o tradutor precisa para responder no mesmo idioma
    const b = base(lang);
    const allowed = s.languages ?? ["pt"];
    if (b === "pt" || !(allowed.includes(b as Lang) || (!["en", "es"].includes(b) && allowed.includes("outros" as Lang)))) return null;
    ptText = q.texts[0] || text;
  }
  if (!lang || base(lang) === "pt") return null;
  const short = base(lang);

  const pt = decideReply(ptText, history, k, { ...s, languages: ["pt"] });
  const ptQuestion = c.neutral ? undefined : ptText;
  if (pt.layer === "ia") return { ...pt, language: (["en", "es"].includes(short) ? short : undefined) as Lang | undefined, langCode: lang, ptQuestion };
  const back = await tr([pt.text], lang, "pt");
  if (!back?.texts[0]) return null;
  return {
    ...pt, text: back.texts[0], language: (["en", "es"].includes(short) ? short : undefined) as Lang | undefined, langCode: lang,
    source: pt.source ? `${pt.source} · traduzido` : "Traduzido do português", ptQuestion, ptAnswer: pt.text,
  };
}
