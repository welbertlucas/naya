"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getClientBySlug, getUser } from "@/lib/data";
import { normalizeBrPhone } from "@/lib/phone";
import { createAdminClient } from "@/lib/supabase/admin";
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

// Formulários com "slug" e "back" (mesmo formato do Motriz) -----------------------------------------

const val = (form: FormData, key: string, max = 300) => {
  const v = String(form.get(key) ?? "").trim().slice(0, max);
  return v || null;
};
const money = (form: FormData, key: string) => {
  const v = val(form, key);
  const n = v ? Number(v.replace(/\./g, "").replace(",", ".")) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

async function formContext(form: FormData, perm: string) {
  const supabase = await createClient();
  const slug = val(form, "slug") ?? "";
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm });
  if (!allowed) back(slug, val(form, "back") ?? "", "Seu perfil não permite essa ação.");
  return { supabase, client };
}
function back(slug: string, to: string, message: string): never {
  const safe = /^[a-z0-9/_-]*(\?[\w=&%.:-]*)?$/i.test(to) ? to : "";
  revalidatePath(`/c/${slug}`, "layout");
  redirect(`/c/${slug}/${safe}${safe.includes("?") ? "&" : "?"}aviso=${encodeURIComponent(message)}`);
}

const SP = "-03:00"; // horário de Brasília
const agendaMessage = (error: { message?: string } | null, ok: string) =>
  !error ? ok : error.message?.includes("HORARIO_OCUPADO") || error.message?.includes("exclusion") ? "Esse horário já está ocupado com esse profissional. Escolha outro." : "Não foi possível salvar.";

export async function createAppointment(form: FormData) {
  const { supabase, client } = await formContext(form, "agenda");
  const to = val(form, "back") ?? "agenda";

  // Cliente existente ou novo (nome e telefone digitados na hora).
  let contactId = val(form, "contact_id");
  const newName = val(form, "new_contact_name", 80);
  if (!contactId && newName) {
    const admin = createAdminClient();
    const phone = normalizeBrPhone(val(form, "new_contact_phone"));
    const existing = phone ? (await admin.from("contacts").select("id").eq("client_id", client.id).eq("phone", phone).maybeSingle()).data : null;
    contactId = existing?.id ?? (await admin.from("contacts").insert({ client_id: client.id, name: newName, phone, source: "outro" }).select("id").single()).data?.id ?? null;
  }
  if (!contactId) back(client.slug, to, "Escolha o cliente ou preencha o nome.");

  const offeringId = val(form, "offering_id");
  const { data: offering } = offeringId ? await supabase.from("offerings").select("duration_min, price, promo_price, promo_until").eq("id", offeringId).eq("client_id", client.id).maybeSingle() : { data: null };
  const day = val(form, "day");
  const time = val(form, "time");
  const minutes = Number(val(form, "minutes")) || offering?.duration_min || 30;
  const startsAt = day && time ? new Date(`${day}T${time}:00${SP}`) : null;
  if (!startsAt || Number.isNaN(startsAt.getTime())) back(client.slug, to, "Confira a data e o horário.");
  const promo = offering?.promo_price !== null && offering?.promo_price !== undefined && (!offering.promo_until || offering.promo_until >= day!);
  const { error } = await supabase.from("appointments").insert({
    client_id: client.id, contact_id: contactId, professional_id: val(form, "professional_id"), offering_id: offeringId,
    starts_at: startsAt!.toISOString(), ends_at: new Date(startsAt!.getTime() + Math.min(Math.max(minutes, 5), 720) * 60000).toISOString(),
    price: money(form, "price") ?? (promo ? offering!.promo_price : offering?.price ?? null), notes: val(form, "notes", 500), source: "equipe",
  });
  back(client.slug, to, agendaMessage(error, "Agendamento criado."));
}

export async function changeAppointment(form: FormData) {
  const { supabase, client } = await formContext(form, "agenda");
  const to = val(form, "back") ?? "agenda";
  const newDay = val(form, "new_day");
  const newTime = val(form, "new_time") ?? "09:00";
  const { error } = await supabase.rpc("change_appointment", {
    target: val(form, "id"),
    new_status: val(form, "status"),
    new_starts_at: newDay ? new Date(`${newDay}T${newTime}:00${SP}`).toISOString() : null,
    reason: val(form, "reason", 200),
  });
  back(client.slug, to, agendaMessage(error, newDay ? "Agendamento remarcado." : "Agendamento atualizado."));
}

// Resposta a quem avaliou (pelo WhatsApp do atendente, por e-mail ou pelo canal do Naya). Fica registrada.
export async function replyNps(form: FormData) {
  const { supabase, client } = await formContext(form, "nps");
  const to = val(form, "back") ?? "nps";
  const mode = val(form, "mode");
  const message = val(form, "message", 2000);
  if (!message) back(client.slug, to, "Escreva a mensagem.");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const { error } = await supabase.from("nps_responses").update({
    reply_text: message, reply_channel: mode === "email" ? "email" : mode === "whatsapp_manual" ? "whatsapp_manual" : "painel",
    replied_at: new Date().toISOString(), replied_by_name: (me as string | null) ?? "Equipe",
  }).eq("id", val(form, "survey_id")).eq("client_id", client.id);
  back(client.slug, to, error ? "Não foi possível registrar a resposta." : mode === "fila" ? "Resposta registrada. Ela sai pelo canal do cliente quando os canais estiverem conectados." : "Resposta registrada.");
}
