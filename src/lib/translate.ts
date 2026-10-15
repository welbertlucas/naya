import "server-only";
import { translationCostMicros } from "@/lib/platform-cost";
import { createAdminClient } from "@/lib/supabase/admin";

// Tradução sem IA: Microsoft Translator (Azure), com uma chave da Naya para todas as empresas.
// Teto mensal abaixo da cota grátis (2 milhões de caracteres): passou, a Naya segue sem traduzir (como antes).
// Sem a chave configurada, nada muda.

export const TRANSLATE_MONTHLY_CAP = 1_900_000;
const ENDPOINT = "https://api.cognitive.microsofttranslator.com/translate?api-version=3.0";

export const translatorConfigured = () => !!process.env.AZURE_TRANSLATOR_KEY && !!process.env.AZURE_TRANSLATOR_REGION;

export async function translationUsedThisMonth() {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const { data } = await createAdminClient().from("translation_usage").select("chars").gte("created_at", start.toISOString()).limit(100000);
  return (data ?? []).reduce((sum, r) => sum + Number(r.chars), 0);
}

// Traduz os textos para "to". Sem "from", o Translator descobre o idioma (vem em "detected").
export async function translate(
  input: { clientId: string; texts: string[]; to: string; from?: string; conversationId?: string | null },
): Promise<{ texts: string[]; detected: string | null; detectedAll: (string | null)[] } | null> {
  const texts = input.texts.map((t) => t.slice(0, 4000));
  const chars = texts.reduce((n, t) => n + t.length, 0);
  if (!translatorConfigured() || !chars) return null;
  if ((await translationUsedThisMonth()) + chars > TRANSLATE_MONTHLY_CAP) return null;

  const url = `${ENDPOINT}&to=${encodeURIComponent(input.to)}${input.from ? `&from=${encodeURIComponent(input.from)}` : ""}`;
  let ok = false;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": process.env.AZURE_TRANSLATOR_KEY!,
        "Ocp-Apim-Subscription-Region": process.env.AZURE_TRANSLATOR_REGION!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(texts.map((Text) => ({ Text }))),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { detectedLanguage?: { language: string }; translations: { text: string }[] }[];
    ok = true;
    const detectedAll = data.map((d) => d.detectedLanguage?.language ?? input.from ?? null);
    return { texts: data.map((d) => d.translations[0]?.text ?? ""), detected: detectedAll[0] ?? null, detectedAll };
  } catch {
    return null;
  } finally {
    await createAdminClient().from("translation_usage").insert({
      client_id: input.clientId, conversation_id: input.conversationId ?? null, chars, from_lang: input.from ?? null, to_lang: input.to, ok, cost_micros: ok ? translationCostMicros(chars) : 0,
    });
  }
}

// Tradutor no formato que a resposta com tradução usa (ligado à empresa e à conversa, para o registro).
export const translatorFor = (clientId: string, conversationId?: string | null) =>
  (texts: string[], to: string, from?: string) => translate({ clientId, texts, to, from, conversationId });
