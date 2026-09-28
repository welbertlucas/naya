import "server-only";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText } from "ai";
import { type AiProvider, costMicros, DEFAULT_MODEL, READY_PROVIDERS } from "@/lib/ai-prompt";
import { decrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

// Interface única de IA: o resto do sistema nunca chama o SDK de um provedor direto.
// Busca a chave da empresa (criptografada), chama o modelo e registra tokens, custo e tempo em ai_usage.

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ChatResult = { ok: true; text: string; model: string; costMicros: number; ms: number } | { ok: false; error: string };

export async function chat(input: {
  clientId: string; provider: AiProvider; model?: string | null; instructions: string; messages: ChatMessage[]; conversationId?: string | null;
}): Promise<ChatResult> {
  if (!READY_PROVIDERS.includes(input.provider)) return { ok: false, error: "Este provedor de IA ainda não está disponível. Escolha o ChatGPT." };
  const admin = createAdminClient();
  const { data: secret } = await admin.from("secrets").select("value_enc")
    .eq("client_id", input.clientId).eq("owner_kind", "ai").is("owner_id", null).eq("name", input.provider).maybeSingle();
  const apiKey = decrypt(secret?.value_enc);
  if (!apiKey) return { ok: false, error: "Falta a chave da API. Cole a chave em Configurações → IA." };

  const model = input.model?.trim() || DEFAULT_MODEL[input.provider];
  const started = Date.now();
  const log = (row: { input_tokens?: number; output_tokens?: number; cost_micros?: number; ok: boolean }) =>
    admin.from("ai_usage").insert({ client_id: input.clientId, conversation_id: input.conversationId ?? null, task: "chat", provider: input.provider, model, ms: Date.now() - started, ...row });
  try {
    const result = await generateText({
      model: createOpenAI({ apiKey })(model),
      instructions: input.instructions,
      messages: input.messages,
      maxOutputTokens: 600,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(25000),
    });
    const inTok = result.usage.inputTokens ?? 0, outTok = result.usage.outputTokens ?? 0;
    const cost = costMicros(model, inTok, outTok);
    await log({ input_tokens: inTok, output_tokens: outTok, cost_micros: cost, ok: true });
    return { ok: true, text: result.text.trim(), model, costMicros: cost, ms: Date.now() - started };
  } catch (e) {
    await log({ ok: false });
    const msg = e instanceof Error ? e.message : String(e);
    if (/api key|401|unauthori[sz]ed/i.test(msg)) return { ok: false, error: "A chave da API foi recusada pela OpenAI. Confira se copiou a chave inteira." };
    if (/quota|billing|429|insufficient/i.test(msg)) return { ok: false, error: "A OpenAI recusou por falta de crédito ou limite. Confira o saldo em platform.openai.com → Billing." };
    if (/model/i.test(msg)) return { ok: false, error: `O modelo “${model}” não foi aceito. Deixe o campo Modelo vazio para usar o padrão.` };
    return { ok: false, error: "A IA não respondeu agora. Tente de novo em instantes." };
  }
}
