"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sendReplyViaConversation } from "@/lib/nps-reply-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Responder uma resposta de pesquisa personalizada: pelo canal da conversa EXISTENTE do contato (nunca cria
// conversa nova) ou por e-mail. Quando é pelo canal, segue exatamente o mesmo caminho de replyAsStaff (ação
// normal de responder em Conversas): grava em messages antes de entregar, e atualiza last_message_at/status/
// assignee da conversa — assim a resposta fica visível no histórico de verdade em /conversas, não só aqui.
// Conversas continua sendo a única área de atendimento; isto aqui é só o atalho que fecha o loop a partir da
// lista de respostas, sem criar nenhum registro de atendimento paralelo.
const str = (form: FormData, key: string, max = 2000) => String(form.get(key) ?? "").trim().slice(0, max);

async function context(form: FormData) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", str(form, "slug", 80)).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "nps" });
  if (allowed !== true) throw new Error("Sem acesso ao NPS");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, who: (me as string | null) ?? "Equipe" };
}
function back(slug: string, message?: string): never {
  revalidatePath(`/c/${slug}/nps/respostas`);
  redirect(`/c/${slug}/nps/respostas${message ? `?aviso=${encodeURIComponent(message)}` : ""}`);
}

export async function replySurveyResponse(form: FormData) {
  const { supabase, client, who } = await context(form);
  const mode = str(form, "mode");
  const responseId = str(form, "response_id", 40);
  const message = str(form, "message", 2000);
  if (!message) back(client.slug, "Escreva a mensagem.");
  if (!["fila", "whatsapp_manual", "email"].includes(mode)) back(client.slug, "Escolha como responder.");
  const { data: resp } = await supabase.from("survey_responses")
    .select("conversation_id, survey_invites:survey_invites!survey_responses_invite_id_fkey(contact_id)").eq("id", responseId).eq("client_id", client.id).maybeSingle();
  const contactId = (resp?.survey_invites as unknown as { contact_id: string | null } | null)?.contact_id ?? null; // nunca do formulário
  const newEmail = str(form, "new_email", 120).toLowerCase();
  if (contactId && newEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
    await createAdminClient().from("contacts").update({ email: newEmail }).eq("id", contactId).eq("client_id", client.id);
  }
  if (mode === "fila") {
    // Só registra como respondida se o canal aceitou o envio.
    const sent = await sendReplyViaConversation(supabase, { clientId: client.id, conversationId: resp?.conversation_id ?? null, contactId, message });
    if (!sent.ok) back(client.slug, sent.error);
  }
  const { error } = await supabase.from("survey_responses").update({
    reply_text: message, reply_channel: mode, replied_at: new Date().toISOString(), replied_by_name: who,
  }).eq("id", responseId).eq("client_id", client.id);
  revalidatePath(`/c/${client.slug}/conversas`, "layout");
  back(client.slug, error ? "Não foi possível registrar a resposta." : mode === "fila" ? "Resposta enviada pelo canal da conversa." : "Resposta registrada.");
}
