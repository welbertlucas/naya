import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { embed, embedMany } from "ai";
import type { SemanticBest } from "@/lib/reply";
import { embedFits, saoPauloDayStart } from "@/lib/embed-quota-rules";
import { embeddingCostMicros } from "@/lib/platform-cost";
import { createAdminClient } from "@/lib/supabase/admin";

// Busca híbrida do Cérebro: palavras (sempre, grátis, funciona mesmo sem IA) + significado (vetores).
// Um modelo de vetores fixo para todo o sistema, com a chave da Naya (GOOGLE_EMBEDDING_KEY, cota grátis do Gemini).
// Sem a chave, os trechos ficam sem vetor e a busca usa só palavras.

export const EMBEDDING_MODEL = "gemini-embedding-001";
const DIMENSIONS = 1536;

export const embeddingsConfigured = () => !!process.env.GOOGLE_EMBEDDING_KEY;

const model = () => createGoogleGenerativeAI({ apiKey: process.env.GOOGLE_EMBEDDING_KEY }).embeddingModel(EMBEDDING_MODEL);
const options = (taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY") => ({ google: { outputDimensionality: DIMENSIONS, taskType } });
const asVector = (v: number[]) => `[${v.join(",")}]`;

// O Gemini nem sempre informa os tokens dos vetores: sem número, registra zero (senão o banco recusa o registro).
// Custo estimado em dólar e dono 'platform': a chave dos vetores é da Naya (D0), então não entra no teto diário da empresa.
async function logUsage(clientId: string, tokens: number | undefined, ms: number, ok: boolean) {
  const { error } = await createAdminClient().from("ai_usage").insert({
    client_id: clientId, task: "embed", provider: "google", model: EMBEDDING_MODEL, input_tokens: Number.isFinite(tokens) ? Math.round(tokens!) : 0, cost_micros: embeddingCostMicros(Number.isFinite(tokens) ? tokens! : 0), cost_owner: "platform", ms, ok,
  });
  if (error) console.error("vetores: falha ao registrar o uso", clientId, error.message);
}

// F66: a empresa ainda cabe no teto diário de chamadas de vetores? Conta as chamadas de hoje (dia de São Paulo) em ai_usage, só desta empresa.
// Leitura com falha conta como "não cabe": a busca segue por palavras, que é grátis e sempre funciona.
export async function embedAllowed(clientId: string, now = new Date()): Promise<boolean> {
  const { count, error } = await createAdminClient().from("ai_usage").select("id", { count: "exact", head: true })
    .eq("client_id", clientId).eq("task", "embed").gte("created_at", saoPauloDayStart(now));
  if (error || count === null) return false;
  return embedFits(count);
}

// Gera o vetor dos trechos que ainda não têm (depois de salvar algo no Cérebro). Pouco por vez, para caber na cota grátis.
export async function embedPendingChunks(clientId: string, limit = 64): Promise<number> {
  if (!embeddingsConfigured()) return 0;
  const db = createAdminClient();
  const { data: rows } = await db.from("brain_chunks").select("id, content").eq("client_id", clientId).is("embedding", null).order("id").limit(limit);
  if (!rows?.length) return 0;
  if (!(await embedAllowed(clientId))) return 0; // F66: teto do dia atingido; os trechos esperam o dia seguinte
  const started = Date.now();
  try {
    const { embeddings, usage } = await embedMany({ model: model(), values: rows.map((r) => r.content.slice(0, 8000)), providerOptions: options("RETRIEVAL_DOCUMENT"), maxRetries: 1 });
    await Promise.all(rows.map((r, i) => db.from("brain_chunks").update({ embedding: asVector(embeddings[i]) }).eq("id", r.id).eq("client_id", clientId)));
    await logUsage(clientId, usage?.tokens, Date.now() - started, true);
    return rows.length;
  } catch (e) {
    console.error("vetores: falha ao gerar", clientId, e instanceof Error ? e.message : e);
    await logUsage(clientId, 0, Date.now() - started, false);
    return 0;
  }
}

export type BrainHit = {
  chunk_id: number; item_id: string | null; document_id: string | null; title: string | null; content: string;
  keyword_rank: number | null; semantic_rank: number | null; similarity: number | null; score: number;
};

// Busca no Cérebro da empresa. Se o vetor da pergunta falhar (sem chave, sem cota), segue só com palavras.
export async function searchBrain(clientId: string, query: string, k = 6): Promise<BrainHit[]> {
  const q = query.trim().slice(0, 1000);
  if (!q) return [];
  let vector: string | null = null;
  if (embeddingsConfigured() && (await embedAllowed(clientId))) { // F66: acima do teto do dia, só palavras
    const started = Date.now();
    try {
      const r = await embed({ model: model(), value: q, providerOptions: options("RETRIEVAL_QUERY"), maxRetries: 0, abortSignal: AbortSignal.timeout(4000) });
      vector = asVector(r.embedding);
      await logUsage(clientId, r.usage?.tokens, Date.now() - started, true);
    } catch {
      await logUsage(clientId, 0, Date.now() - started, false);
    }
  }
  const { data, error } = await createAdminClient().rpc("brain_search", { target: clientId, q, q_embedding: vector, k });
  if (error) {
    console.error("busca do Cérebro falhou", clientId, error.message);
    return [];
  }
  return (data ?? []) as BrainHit[];
}

// Parecença por significado de cada pergunta achada, para conferir a resposta direta (nível 1).
// Sem nenhum trecho com vetor, devolve nada: aí vale só a busca por palavras.
export function semanticOf(hits: BrainHit[]): Record<string, number> | undefined {
  if (!hits.some((h) => h.semantic_rank !== null)) return undefined;
  const out: Record<string, number> = {};
  for (const h of hits) if (h.item_id && h.title && h.similarity !== null) out[h.title] = Math.max(out[h.title] ?? 0, Number(h.similarity));
  return out;
}

// Item do Cérebro (pergunta aprovada ou resposta do questionário) mais parecido com a mensagem, e a vantagem sobre o segundo.
// O trecho de um item é "pergunta: resposta"; a resposta é o que vem depois do título.
// Itens que são instruções para a IA (tom de voz, palavras proibidas, limites) ficam de fora: não são resposta para o cliente.
export function bestItemOf(hits: BrainHit[], skip: readonly string[] = []): SemanticBest | undefined {
  const items = hits.filter((h) => h.item_id && h.title && h.similarity !== null && !skip.includes(h.item_id)).sort((a, b) => Number(b.similarity) - Number(a.similarity));
  const best = items[0];
  if (!best) return undefined;
  const second = items.find((h) => h.item_id !== best.item_id);
  const answer = best.content.startsWith(`${best.title}: `) ? best.content.slice(best.title!.length + 2) : best.content;
  return { title: best.title!, answer, similarity: Number(best.similarity), margin: Number(best.similarity) - Number(second?.similarity ?? 0) };
}
