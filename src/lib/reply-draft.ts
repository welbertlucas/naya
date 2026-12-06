// F77: rascunho de resposta para a equipe. O atendente clica em "Sugerir resposta", a IA da empresa escreve um texto e ele cai no campo
// de resposta. NADA é enviado daqui: quem envia é o atendente, pelo caminho de sempre (replyAsStaff), depois de revisar.
// Usa o mesmo contexto da Naya (Cérebro, catálogo, horários, memória do contato) e a mesma trava de preço da F62: rascunho que cita
// valor fora do que a empresa informou não aparece. Custo: uma chamada de IA na chave da empresa, registrada em ai_usage (task "chat").
import { buildInstructions, pickContext } from "@/lib/ai-prompt";
import { chat } from "@/lib/ai";
import { embeddingsConfigured, searchBrain } from "@/lib/brain-search";
import { docHits } from "@/lib/core";
import { memoryContext } from "@/lib/memory-rules";
import { checkPrices } from "@/lib/price-guard";
import { aiRuntime, loadReplyContext } from "@/lib/reply-data";
import { createAdminClient } from "@/lib/supabase/admin";

export type DraftMsg = { direction: "in" | "out"; author: string | null; body: string | null; transcript?: string | null };
export type DraftResult = { ok: true; text: string } | { ok: false; error: string };

export const DRAFT_MESSAGES = 16; // últimas mensagens lidas pela IA (o resumo da passagem cobre o começo)

export const DRAFT_NO_AI = "A IA não está disponível para esta empresa (sem chave salva ou teto de gasto do dia atingido). Escreva a resposta.";
export const DRAFT_FAILED = "A IA não conseguiu sugerir agora. Tente de novo em instantes ou escreva a resposta.";
export const DRAFT_PRICE = "A sugestão citava um valor que não está no catálogo nem no Cérebro, então foi descartada. Confira o valor e escreva a resposta.";
export const DRAFT_EMPTY = "Ainda não há mensagem do cliente para responder.";

// Texto que a IA lê: quem disse o quê. A mensagem de voz vale pela transcrição.
export function draftTranscript(rows: DraftMsg[]): string {
  return rows
    .map((m) => {
      const text = (m.transcript || m.body || "").trim();
      if (!text) return null;
      const who = m.direction === "in" ? "Cliente" : m.author === "equipe" ? "Equipe" : m.author === "sistema" ? "Sistema" : "Naya";
      return `${who}: ${text}`;
    })
    .filter(Boolean)
    .join("\n")
    .slice(-8000);
}

// Pergunta que guia a busca no Cérebro: as últimas falas do cliente.
export function lastClientWords(rows: DraftMsg[]): string {
  return rows.filter((m) => m.direction === "in").slice(-3).map((m) => (m.transcript || m.body || "").trim()).filter(Boolean).join(" ").slice(-1000);
}

// Regras do rascunho, somadas às instruções de sempre da Naya.
export function draftRules(summary: string | null): string {
  return [
    "TAREFA AGORA: escreva um RASCUNHO da próxima mensagem para o cliente. Um atendente humano da empresa vai revisar e enviar; você não está falando direto com o cliente.",
    "Escreva só o texto da mensagem, pronto para enviar: sem título, sem aspas, sem explicar o que fez e sem assinatura (o atendente assina sozinho).",
    "Responda ao que o cliente pediu e ainda não foi respondido. Use só informações da empresa que estão nestas instruções; o que não estiver aqui, não invente: deixe um espaço como [confirmar: ...] para o atendente preencher.",
    "Não cite preço, desconto, condição de pagamento nem gratuidade que não esteja nestas instruções.",
    "Não diga que vai passar para a equipe: quem envia esta mensagem já é a equipe.",
    summary ? `Resumo do atendimento feito quando a conversa passou para a equipe: ${summary.slice(0, 800)}` : "",
  ].filter(Boolean).join("\n");
}

// Valores que o rascunho pode citar: o que a empresa informou e o que a empresa (Naya ou equipe) já disse nesta conversa. O que o cliente disse não conta.
export function draftPriceSources(companyInstructions: string, offerings: { name: string; price: string }[], rows: DraftMsg[]): string[] {
  return [companyInstructions, ...offerings.map((o) => `${o.name}: ${o.price}`), ...rows.filter((m) => m.direction === "out").map((m) => m.body ?? "")];
}

// Gera o rascunho. clientId e conversationId vêm do servidor (a action confere a permissão e que a conversa é desta empresa); tudo aqui filtra por client_id.
export async function draftReply(client: { id: string; slug: string; name: string }, conversationId: string): Promise<DraftResult> {
  const db = createAdminClient();
  const { data: conv } = await db.from("conversations").select("id, contact_id, summary").eq("id", conversationId).eq("client_id", client.id).maybeSingle();
  if (!conv) return { ok: false, error: DRAFT_FAILED };
  const [{ data: recent }, ctx, ai, { data: facts }] = await Promise.all([
    db.from("messages").select("direction, author, body, transcript").eq("conversation_id", conv.id).eq("client_id", client.id).order("created_at", { ascending: false }).limit(DRAFT_MESSAGES),
    loadReplyContext(client, db as never),
    aiRuntime(client.id, db as never),
    conv.contact_id
      ? db.from("contact_memory").select("fact").eq("client_id", client.id).eq("contact_id", conv.contact_id).order("created_at", { ascending: false }).limit(10)
      : Promise.resolve({ data: [] as { fact: string }[] }),
  ]);
  const rows = ((recent ?? []) as DraftMsg[]).reverse();
  if (!rows.some((m) => m.direction === "in")) return { ok: false, error: DRAFT_EMPTY };
  if (!ai.chain.length || !ai.underBudget) return { ok: false, error: DRAFT_NO_AI };
  const asked = lastClientWords(rows);
  const hits = asked && embeddingsConfigured() ? await searchBrain(client.id, asked).catch(() => []) : [];
  const brainCtx = pickContext(ctx.chunks, asked, 14000, docHits(hits));
  const memory = memoryContext(((facts ?? []) as { fact: string }[]).map((f) => f.fact));
  const instructions = `${buildInstructions(ctx.knowledge, null, [brainCtx, memory].filter(Boolean).join("\n\n"))}\n\n${draftRules(conv.summary as string | null)}`;
  const res = await chat({
    clientId: client.id, chain: ai.chain, conversationId: conv.id, instructions,
    messages: [{ role: "user", content: `Conversa até agora:\n${draftTranscript(rows)}\n\nEscreva o rascunho da próxima mensagem da empresa.` }],
  });
  if (!res.ok || !res.text.trim()) return { ok: false, error: DRAFT_FAILED };
  // F62: sem a memória do contato nas fontes (vem do que o cliente disse).
  const companyOnly = buildInstructions(ctx.knowledge, null, brainCtx);
  const check = checkPrices(res.text, draftPriceSources(companyOnly, ctx.knowledge.offerings, rows));
  if (!check.ok) {
    console.warn("ia: rascunho descartado por valor fora do catálogo", { cliente: client.id, conversa: conv.id, quantos: check.problems.length }); // sem texto nem valores
    return { ok: false, error: DRAFT_PRICE };
  }
  return { ok: true, text: res.text.trim().slice(0, 4000) };
}
