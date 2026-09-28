import "server-only";
import { learnDecision } from "@/lib/learning-rules";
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
