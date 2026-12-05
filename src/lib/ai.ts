import "server-only";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, isStepCount, type LanguageModel, type ToolSet } from "ai";
import { type AiProvider, BACKUP_MODEL, costMicros, DEFAULT_MODEL, overloaded, PROVIDER_LABEL } from "@/lib/ai-prompt";
import { decrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

// Interface única de IA: o resto do sistema nunca chama o SDK de um provedor direto.
// Tenta a IA principal e, se falhar, o plano B na ordem; cada tentativa fica registrada em ai_usage.

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ChatResult =
  | { ok: true; text: string; provider: AiProvider; model: string; costMicros: number; ms: number; failed: string[] }
  | { ok: false; error: string; failed: string[] };

const MODELS: Record<AiProvider, (apiKey: string, model: string) => LanguageModel> = {
  openai: (apiKey, model) => createOpenAI({ apiKey })(model),
  anthropic: (apiKey, model) => createAnthropic({ apiKey })(model),
  google: (apiKey, model) => createGoogleGenerativeAI({ apiKey })(model),
};

// Quais IAs têm chave salva (só os nomes, nunca o valor).
export async function aiKeys(clientId: string) {
  const { data } = await createAdminClient().from("secrets").select("name, value_enc").eq("client_id", clientId).eq("owner_kind", "ai").is("owner_id", null);
  return data ?? [];
}

function explain(provider: AiProvider, model: string, msg: string) {
  const who = PROVIDER_LABEL[provider];
  if (/api key|401|403|unauthori[sz]ed|permission/i.test(msg)) return `${who}: a chave foi recusada. Confira se copiou a chave inteira ou se ela venceu.`;
  if (/quota|billing|credit|429|insufficient|exhausted/i.test(msg)) return `${who}: sem crédito ou limite atingido. Confira o saldo no site do provedor.`;
  if (/model/i.test(msg)) return `${who}: o modelo “${model}” não foi aceito. Deixe o campo Modelo vazio para usar o padrão.`;
  return `${who}: não respondeu agora.`;
}

// Abre a chave salva sem deixar um segredo incompatível (outra NAYA_SECRET) derrubar a cadeia. Nunca expõe a chave nem o texto cifrado.
function openKey(sealed: string | null | undefined): { key: string | null; unreadable: boolean } {
  try {
    return { key: decrypt(sealed), unreadable: false };
  } catch {
    return { key: null, unreadable: true };
  }
}

export async function chat(input: {
  clientId: string; chain: { provider: AiProvider; model: string }[]; instructions: string; messages: ChatMessage[]; conversationId?: string | null;
  // Barra "Peça para a Naya": ferramentas que consultam o sistema, em vários passos.
  task?: "chat" | "assistant" | "report" | "copy" | "interview" | "summary" | "classify"; tools?: ToolSet; maxSteps?: number;
  maxOutputTokens?: number; // textos mais longos (ex.: resposta formal) pedem mais espaço que uma resposta de chat
}): Promise<ChatResult> {
  if (!input.chain.length) return { ok: false, error: "Nenhuma IA com chave salva. Cole a chave em Configurações → IA.", failed: [] };
  const admin = createAdminClient();
  const keys = new Map((await aiKeys(input.clientId)).map((k) => [k.name, k.value_enc]));
  const failed: string[] = [];
  // Cada IA da ordem, e dentro dela o modelo reserva se o escolhido estiver sobrecarregado.
  const attempts = input.chain.flatMap(({ provider, model }) => [{ provider, model, backup: false }, ...(BACKUP_MODEL[provider] && BACKUP_MODEL[provider] !== model ? [{ provider, model: BACKUP_MODEL[provider]!, backup: true }] : [])]);
  let skipBackupOf: AiProvider | null = null;
  for (const { provider, model, backup } of attempts) {
    if (backup && skipBackupOf !== provider) continue; // o principal respondeu ou falhou por outro motivo
    skipBackupOf = null;
    const { key: apiKey, unreadable } = openKey(keys.get(provider));
    if (unreadable) { failed.push(`${PROVIDER_LABEL[provider]}: a chave salva não pôde ser aberta neste ambiente.`); continue; }
    if (!apiKey) { failed.push(`${PROVIDER_LABEL[provider]}: falta a chave.`); continue; }
    const started = Date.now();
    const log = (row: { input_tokens?: number; output_tokens?: number; cost_micros?: number; ok: boolean }) =>
      admin.from("ai_usage").insert({ client_id: input.clientId, conversation_id: input.conversationId ?? null, task: input.task ?? "chat", provider, model, ms: Date.now() - started, ...row });
    try {
      const result = await generateText({
        model: MODELS[provider](apiKey, model),
        instructions: input.instructions,
        messages: input.messages,
        ...(input.tools ? { tools: input.tools, stopWhen: isStepCount(input.maxSteps ?? 6) } : {}),
        maxOutputTokens: input.maxOutputTokens ?? 800,
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(input.tools ? 45000 : 25000),
      });
      const inTok = result.totalUsage.inputTokens ?? 0, outTok = result.totalUsage.outputTokens ?? 0;
      const cost = costMicros(model, inTok, outTok, provider);
      await log({ input_tokens: inTok, output_tokens: outTok, cost_micros: cost, ok: true });
      return { ok: true, text: result.text.trim(), provider, model, costMicros: cost, ms: Date.now() - started, failed };
    } catch (e) {
      await log({ ok: false });
      const msg = e instanceof Error ? e.message : String(e);
      if (!backup && overloaded(msg)) skipBackupOf = provider; // tenta o modelo reserva do mesmo provedor
      const why = overloaded(msg) ? `${PROVIDER_LABEL[provider]} (${model}): sobrecarregado.` : explain(provider, model, msg);
      failed.push(why);
      // Motivo nos logs do servidor: só o texto explicado (nunca a mensagem crua do provedor, que pode trazer parte da chave).
      console.warn("ia: falhou", JSON.stringify({ client: input.clientId, task: input.task ?? "chat", provider, model, motivo: why }));
    }
  }
  return { ok: false, error: failed.join(" "), failed };
}

// Transcrição de áudio (cliente mandou voz): pelo Gemini, que entende áudio e tem cota grátis.
// Sem chave do Gemini, devolve null (a Naya pede para a pessoa escrever). Registra em ai_usage como "transcribe".
export async function transcribe(input: { clientId: string; audio: Uint8Array; mime: string; conversationId?: string | null }): Promise<string | null> {
  const { key } = openKey((await aiKeys(input.clientId)).find((k) => k.name === "google")?.value_enc);
  if (!key) return null;
  for (const model of [DEFAULT_MODEL.google, BACKUP_MODEL.google!]) {
    const text = await transcribeWith(key, model, input);
    if (text !== undefined) return text;
  }
  return null;
}

// undefined = falhou (tenta o próximo modelo); null = não havia fala.
async function transcribeWith(key: string, model: string, input: { clientId: string; audio: Uint8Array; mime: string; conversationId?: string | null }): Promise<string | null | undefined> {
  const started = Date.now();
  const log = (row: { input_tokens?: number; output_tokens?: number; cost_micros?: number; ok: boolean }) =>
    createAdminClient().from("ai_usage").insert({ client_id: input.clientId, conversation_id: input.conversationId ?? null, task: "transcribe", provider: "google", model, ms: Date.now() - started, ...row });
  try {
    const result = await generateText({
      model: MODELS.google(key, model),
      messages: [{ role: "user", content: [
        { type: "text", text: "Transcreva este áudio exatamente como foi falado, no idioma original. Responda só com a transcrição, sem comentários. Se não houver fala, responda vazio." },
        { type: "file", mediaType: input.mime, data: input.audio },
      ] }],
      maxOutputTokens: 800,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(30000),
    });
    const inTok = result.totalUsage.inputTokens ?? 0, outTok = result.totalUsage.outputTokens ?? 0;
    await log({ input_tokens: inTok, output_tokens: outTok, cost_micros: costMicros(model, inTok, outTok, "google"), ok: true });
    return result.text.trim() || null;
  } catch {
    await log({ ok: false });
    return undefined;
  }
}
