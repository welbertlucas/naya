import "server-only";
import { audioSeconds } from "@/lib/audio-duration";
import { speechCostMicros, sttCostMicros } from "@/lib/platform-cost";
import { createAdminClient } from "@/lib/supabase/admin";

// A Naya fala: Azure Speech (voz neural), com uma chave da Naya para todas as empresas.
// Gera direto no formato de mensagem de voz do Telegram (OGG/Opus). Teto mensal abaixo da cota grátis (500 mil caracteres).
// Sem a chave configurada ou no teto, a Naya só responde por escrito (como antes).

export const SPEECH_MONTHLY_CAP = 450_000;
export const SPEECH_MAX_CHARS = 1000; // resposta longa demais vai só por escrito

export const speechConfigured = () => !!process.env.AZURE_SPEECH_KEY && !!process.env.AZURE_SPEECH_REGION;

// Vozes por idioma: [feminina, masculina]. Idioma fora da lista: sem áudio.
const VOICES: Record<string, [string, string, string]> = {
  pt: ["pt-BR", "pt-BR-FranciscaNeural", "pt-BR-AntonioNeural"],
  en: ["en-US", "en-US-JennyNeural", "en-US-GuyNeural"],
  es: ["es-ES", "es-ES-ElviraNeural", "es-ES-AlvaroNeural"],
  fr: ["fr-FR", "fr-FR-DeniseNeural", "fr-FR-HenriNeural"],
  it: ["it-IT", "it-IT-ElsaNeural", "it-IT-DiegoNeural"],
  de: ["de-DE", "de-DE-KatjaNeural", "de-DE-ConradNeural"],
  ru: ["ru-RU", "ru-RU-SvetlanaNeural", "ru-RU-DmitryNeural"],
  zh: ["zh-CN", "zh-CN-XiaoxiaoNeural", "zh-CN-YunxiNeural"],
  ja: ["ja-JP", "ja-JP-NanamiNeural", "ja-JP-KeitaNeural"],
};
export function voiceFor(lang: string | null | undefined, gender: string) {
  const v = VOICES[(lang ?? "pt").toLowerCase().split("-")[0]];
  return v ? { locale: v[0], name: gender === "masculina" ? v[2] : v[1] } : null;
}

// Texto pronto para falar: sem emojis, marcações e links (a voz leria "https dois pontos…").
export function speakable(text: string) {
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_~`#>]/g, "")
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u20E3/gu, "")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

async function usedThisMonth() {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const { data } = await createAdminClient().from("speech_usage").select("chars").gte("created_at", start.toISOString()).limit(100000);
  return (data ?? []).reduce((sum, r) => sum + Number(r.chars), 0);
}

// format: "ogg" (padrão, mensagem de voz do Telegram) ou "mp3" (toca em qualquer navegador, usado na amostra do painel).
export async function synthesize(input: { clientId: string; text: string; lang: string | null; gender: string; conversationId?: string | null; format?: "ogg" | "mp3" }): Promise<Uint8Array | null> {
  const voice = voiceFor(input.lang, input.gender);
  const text = speakable(input.text);
  if (!speechConfigured() || !voice || !text || text.length > SPEECH_MAX_CHARS) return null;
  if ((await usedThisMonth()) + text.length > SPEECH_MONTHLY_CAP) return null;
  let ok = false;
  try {
    const res = await fetch(`https://${process.env.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": process.env.AZURE_SPEECH_KEY!,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": input.format === "mp3" ? "audio-24khz-48kbitrate-mono-mp3" : "ogg-24khz-16bit-mono-opus",
        "User-Agent": "naya",
      },
      body: `<speak version="1.0" xml:lang="${voice.locale}"><voice name="${voice.name}">${xml(text)}</voice></speak>`,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    ok = true;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  } finally {
    await createAdminClient().from("speech_usage").insert({ client_id: input.clientId, conversation_id: input.conversationId ?? null, chars: text.length, lang: voice.locale, ok, cost_micros: ok ? speechCostMicros(text.length) : 0 });
  }
}

// A Naya ouve: Azure Speech converte o áudio em texto (voz do Telegram em OGG/Opus, ou WAV do simulador).
// Não usa IA nem tokens; cota grátis própria (5 horas de áudio por mês). Precisa saber o idioma: o da conversa ou português.
export async function recognize(input: { clientId: string; audio: Uint8Array; mime: string; lang: string | null; conversationId?: string | null }): Promise<string | null> {
  const locale = voiceFor(input.lang, "feminina")?.locale ?? "pt-BR";
  const type = input.mime.includes("wav") ? "audio/wav; codecs=audio/pcm; samplerate=16000" : input.mime.includes("ogg") ? "audio/ogg; codecs=opus" : null;
  if (!speechConfigured() || !type) return null; // outros formatos: fica para o Gemini
  let ok = false;
  const seconds = audioSeconds(input.audio, input.mime);
  try {
    const res = await fetch(`https://${process.env.AZURE_SPEECH_REGION}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=${locale}&format=simple`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": process.env.AZURE_SPEECH_KEY!, "Content-Type": type, Accept: "application/json" },
      body: input.audio as BodyInit,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { RecognitionStatus?: string; DisplayText?: string };
    ok = data.RecognitionStatus === "Success";
    return ok ? data.DisplayText?.trim() || null : null;
  } catch {
    return null;
  } finally {
    await createAdminClient().from("speech_usage").insert({ client_id: input.clientId, conversation_id: input.conversationId ?? null, chars: 0, lang: `ouvir:${locale}`, ok, audio_ms: Math.round(seconds * 1000), cost_micros: ok ? sttCostMicros(seconds) : 0 });
  }
}
