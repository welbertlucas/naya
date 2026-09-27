"use server";

import { revalidatePath } from "next/cache";
import { getClientBySlug, getUser } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

// Ações do painel. Todas usam a sessão de quem está logado: as regras de acesso do banco decidem quem pode.

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function assumeConversation(slug: string, id: string) {
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  await (await createClient()).from("conversations").update({ status: "humano", assignee: user.id, handoff_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}`, "layout");
}

export async function returnToAi(slug: string, id: string) {
  const client = await getClientBySlug(slug);
  await (await createClient()).from("conversations").update({ status: "ia", assignee: null }).eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}`, "layout");
}

export async function closeConversation(slug: string, id: string) {
  const client = await getClientBySlug(slug);
  await (await createClient()).from("conversations").update({ status: "encerrada" }).eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}`, "layout");
}

// Resposta da equipe. Por enquanto fica só no painel (os canais de verdade entram depois).
export async function replyAsStaff(slug: string, id: string, form: FormData) {
  const body = str(form, "body").slice(0, 4000);
  if (!body) return;
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  const supabase = await createClient();
  const { data: conv } = await supabase.from("conversations").select("id, channel_id, status").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!conv) return;
  const now = new Date().toISOString();
  await supabase.from("messages").insert({ client_id: client.id, conversation_id: id, channel_id: conv.channel_id, direction: "out", author: "equipe", author_user: user.id, body, created_at: now });
  await supabase.from("conversations").update({ last_message_at: now, status: "humano", assignee: user.id }).eq("id", id);
  revalidatePath(`/c/${slug}`, "layout");
}

const APPT = ["marcado", "confirmado", "compareceu", "faltou", "cancelado"];
export async function setAppointmentStatus(slug: string, id: string, status: string) {
  if (!APPT.includes(status)) return;
  const client = await getClientBySlug(slug);
  await (await createClient()).from("appointments").update({ status }).eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}`, "layout");
}

export async function saveBrainItem(slug: string, id: string, form: FormData) {
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  const supabase = await createClient();
  const { data: before } = await supabase.from("brain_items").select("*").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!before) return;
  const answer = str(form, "answer").slice(0, 4000);
  const question = form.has("question") ? str(form, "question").slice(0, 300) : before.question;
  await supabase.from("brain_items")
    .update({ answer, question, version: before.version + 1, updated_by: user.id, updated_at: new Date().toISOString() })
    .eq("id", id);
  revalidatePath(`/c/${slug}/cerebro`);
}

export async function saveQuestionnaire(slug: string, key: string, layer: string, question: string, form: FormData) {
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  const answer = str(form, "answer").slice(0, 4000);
  const supabase = await createClient();
  const { data: before } = await supabase.from("brain_items").select("*").eq("client_id", client.id).eq("key", key).maybeSingle();
  const now = new Date().toISOString();
  if (before) await supabase.from("brain_items").update({ answer, version: before.version + 1, updated_by: user.id, updated_at: now }).eq("id", before.id);
  else await supabase.from("brain_items").insert({ client_id: client.id, key, layer, question, answer, source: "manual", updated_by: user.id });
  revalidatePath(`/c/${slug}/cerebro`);
}

// "Ensine o Cérebro": a resposta do dono vira pergunta frequente aprovada.
export async function answerPending(slug: string, id: string, form: FormData) {
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  const answer = str(form, "answer").slice(0, 4000);
  if (!answer) return;
  const supabase = await createClient();
  const { data: p } = await supabase.from("brain_pending").select("question").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!p) return;
  await supabase.from("brain_items").insert({ client_id: client.id, layer: "faq", question: p.question, answer, source: "suggested", updated_by: user.id });
  await supabase.from("brain_pending").update({ status: "resolvida" }).eq("id", id);
  revalidatePath(`/c/${slug}/cerebro`);
}

export async function dismissPending(slug: string, id: string) {
  const client = await getClientBySlug(slug);
  await (await createClient()).from("brain_pending").update({ status: "descartada" }).eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}/cerebro`);
}

export async function deleteMemory(slug: string, contactId: string, id: string) {
  const client = await getClientBySlug(slug);
  await (await createClient()).from("contact_memory").delete().eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}/clientes/${contactId}`);
}
