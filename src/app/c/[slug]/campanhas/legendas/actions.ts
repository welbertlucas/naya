"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chat } from "@/lib/ai";
import { CHANNELS, OBJECTIVES } from "@/lib/copies";
import { budgetNotice } from "@/lib/ai-budget";
import { aiRuntime } from "@/lib/reply-data";
import { createClient } from "@/lib/supabase/server";

const str = (form: FormData, key: string, max = 300) => String(form.get(key) ?? "").trim().slice(0, max);

async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug");
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, who: (me as string | null) ?? "Equipe" };
}
function done(slug: string, back: string, message: string): never {
  revalidatePath(`/c/${slug}/campanhas/legendas`);
  const safe = /^[\w=&%.:-]*$/.test(back) ? back : "";
  redirect(`/c/${slug}/campanhas/legendas?${safe ? `${safe}&` : ""}aviso=${encodeURIComponent(message)}`);
}

// Guarda uma legenda na biblioteca da empresa (para reaproveitar depois).
export async function saveCopy(form: FormData) {
  const { supabase, client, who } = await context(form);
  const body = str(form, "body", 8000);
  const objective = str(form, "objective", 30);
  const channel = str(form, "channel", 30);
  if (!body || !(objective in OBJECTIVES) || !(channel in CHANNELS)) done(client.slug, str(form, "back", 400), "Não foi possível salvar.");
  const { error } = await supabase.from("content_copies").insert({ client_id: client.id, objective, channel, title: str(form, "title", 120) || null, body, created_by_name: who });
  done(client.slug, str(form, "back", 400), error ? "Não foi possível salvar." : "Legenda salva na biblioteca.");
}

export type AiCopyState = { text?: string; error?: string } | null;

// Escreve um texto livre com a IA conectada da empresa (Configurações → Inteligência artificial). Sem IA ligada
// ou sem crédito no dia, devolve um aviso em vez de travar a tela.
export async function generateAiCopy(_prev: AiCopyState, form: FormData): Promise<AiCopyState> {
  const supabase = await createClient();
  const slug = str(form, "slug");
  const { data: client } = await supabase.from("clients").select("id, name, segment").eq("slug", slug).maybeSingle();
  if (!client) return { error: "Empresa não encontrada." };
  const prompt = str(form, "prompt", 3000);
  if (!prompt) return { error: "Escreva o que você quer que a IA escreva." };
  const ai = await aiRuntime(client.id, supabase);
  if (!ai.chain.length) return { error: "Nenhuma IA conectada ainda. Ligue uma em Configurações › Inteligência artificial." };
  if (!ai.underBudget) return { error: budgetNotice(ai.blocked, "O teto de gasto diário de IA já foi atingido hoje. Tente de novo amanhã ou aumente o limite em Configurações › IA.") };
  const instructions = `Você escreve textos sem nenhum erro de português (padrão Brasil) para a empresa "${client.name}"` +
    `${client.segment ? ` (segmento: ${client.segment})` : ""}, sobre qualquer assunto que ela precisar: mensagem curta para um cliente, resposta formal a uma reclamação (inclusive Procon ou outro órgão), e-mail, comunicado, carta, explicação técnica etc.` +
    " Escolha o tom, a formalidade e o TAMANHO do texto pelo que o pedido realmente exige — uma resposta formal deve ser completa e bem desenvolvida, com todos os parágrafos que o assunto pedir, nunca resumida a um convite para conversar depois." +
    " Não invente preços, promoções, datas, números de protocolo ou fatos que não foram informados no pedido; onde faltar uma informação, deixe um espaço claro como [completar] em vez de inventar." +
    " Devolva só o texto pronto para copiar e usar, sem explicações nem comentários sobre o que você fez.";
  const res = await chat({ clientId: client.id, chain: ai.chain, task: "copy", instructions, messages: [{ role: "user", content: prompt }], maxOutputTokens: 1700 });
  return res.ok ? { text: res.text } : { error: res.error };
}

export async function deleteCopy(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("content_copies").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, str(form, "back", 400), "Legenda removida.");
}
