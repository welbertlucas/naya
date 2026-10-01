"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { deliverToChannel } from "@/lib/core";
import { getUser } from "@/lib/data";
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
  const { data: resp } = await supabase.from("survey_responses").select("conversation_id").eq("id", responseId).eq("client_id", client.id).maybeSingle();
  const newEmail = str(form, "new_email", 120).toLowerCase();
  const contactId = str(form, "contact_id", 40);
  if (contactId && newEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
    await createAdminClient().from("contacts").update({ email: newEmail }).eq("id", contactId).eq("client_id", client.id);
  }
  if (mode === "fila") {
    if (!resp?.conversation_id) back(client.slug, "Não consegui enviar pelo canal da conversa (desconectado ou sem histórico). Tente por e-mail.");
    const user = await getUser();
    const { data: conv } = await supabase.from("conversations").select("channel_id").eq("id", resp.conversation_id).maybeSingle();
    const now = new Date().toISOString();
    const { data: saved } = await supabase.from("messages").insert({
      client_id: client.id, conversation_id: resp.conversation_id, channel_id: conv?.channel_id, direction: "out", author: "equipe", author_user: user.id, body: message, created_at: now,
    }).select("id").single();
    const sent = await deliverToChannel(client.id, resp.conversation_id, { text: message });
    if (!sent) back(client.slug, "Não consegui enviar pelo canal da conversa (desconectado ou sem histórico). Tente por e-mail.");
    if (saved) await supabase.from("messages").update(sent.ok ? { external_id: sent.externalId } : { delivery_status: "falhou" }).eq("id", saved.id);
    await supabase.from("conversations").update({ last_message_at: now, status: "humano", assignee: user.id }).eq("id", resp.conversation_id);
  }
  const { error } = await supabase.from("survey_responses").update({
    reply_text: message, reply_channel: mode === "email" ? "email" : "fila",
    replied_at: new Date().toISOString(), replied_by_name: who,
  }).eq("id", responseId).eq("client_id", client.id);
  revalidatePath(`/c/${client.slug}/conversas`, "layout");
  back(client.slug, error ? "Não foi possível registrar a resposta." : mode === "fila" ? "Resposta enviada pelo canal da conversa." : "Resposta registrada.");
}
