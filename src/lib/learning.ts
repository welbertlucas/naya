import "server-only";
import { learnDecision, looksLikeQuestion, sameQuestion } from "@/lib/learning-rules";
import type { Knowledge } from "@/lib/reply";
import { createAdminClient } from "@/lib/supabase/admin";

// A Naya aprende com as respostas da IA: cada resposta vira uma sugestão em "Ensine a Naya".
// Só vale depois que alguém da equipe confere e aprova (preços e promoções mudam; a IA pode errar).
export async function learnFromAi(input: { clientId: string; question: string; answer: string; faqs: Knowledge["faqs"]; conversationId?: string | null }) {
  const db = createAdminClient();
  const { data: open } = await db.from("brain_pending").select("question").eq("client_id", input.clientId).eq("status", "aberta").limit(200);
  const decision = learnDecision(input.question, input.answer, input.faqs, (open ?? []).map((o) => o.question));
  if (decision === "ignorar") return decision;
  await db.from("brain_pending").insert({
    client_id: input.clientId, kind: decision === "sugestao" ? "sugestao_faq" : "sem_resposta",
    question: input.question.slice(0, 500), suggested_answer: decision === "sugestao" ? input.answer.slice(0, 3000) : null, conversation_id: input.conversationId ?? null,
  });
  return decision;
}

// A Naya aprende com a equipe: quando alguém responde uma pergunta do cliente pelo painel, a resposta vira sugestão
// em "Ensine a Naya" (se a Naya não sabia, a pendência "sem resposta" ganha a resposta da equipe). O dono aprova.
export async function learnFromStaff(input: { clientId: string; conversationId: string; answer: string }) {
  const db = createAdminClient();
  const { data: items } = await db.from("brain_items").select("question, answer").eq("client_id", input.clientId).eq("layer", "faq").eq("approved", true);
  const faqs = (items ?? []).map((i) => ({ question: i.question ?? "", answer: i.answer }));
  const { data: last } = await db.from("messages").select("body, direction").eq("conversation_id", input.conversationId).eq("client_id", input.clientId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(4);
  const question = (last ?? []).find((m) => m.direction === "in")?.body ?? "";
  if (!question || !looksLikeQuestion(question)) return "ignorar";
  const { data: open } = await db.from("brain_pending").select("id, question, kind").eq("client_id", input.clientId).eq("status", "aberta").limit(200);
  const waiting = (open ?? []).find((o) => o.kind === "sem_resposta" && sameQuestion(o.question, question));
  const decision = learnDecision(question, input.answer, faqs, (open ?? []).filter((o) => o !== waiting).map((o) => o.question));
  if (decision !== "sugestao") return decision === "sem_resposta" ? "ignorar" : decision; // a equipe também não sabia
  const row = { kind: "sugestao_faq", suggested_answer: input.answer.slice(0, 3000), origin: "equipe", conversation_id: input.conversationId };
  if (waiting) await db.from("brain_pending").update(row).eq("id", waiting.id).eq("client_id", input.clientId);
  else await db.from("brain_pending").insert({ client_id: input.clientId, question: question.slice(0, 500), ...row });
  return "sugestao";
}
