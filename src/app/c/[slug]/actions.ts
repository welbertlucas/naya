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

// Radar ---------------------------------------------------------------------------------------------

async function myName(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string) {
  const { data } = await supabase.rpc("my_name", { target: clientId });
  return (data as string | null) ?? "Equipe";
}
const numVal = (form: FormData, key: string) => {
  const v = val(form, key);
  const n = v ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

export async function queueTasks(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  const to = val(form, "back") ?? "radar";
  const ids = form.getAll("contact_ids").map(String);
  const kind = val(form, "kind") === "contato_equipe" ? "contato_equipe" : "mensagem_ia";
  const template = val(form, "message", 2000) ?? "";
  if (!ids.length) back(client.slug, to, "Selecione pelo menos um cliente.");
  const { data: contacts } = await supabase.from("contacts").select("id, opted_out_at").eq("client_id", client.id).in("id", ids);
  const allowed = (contacts ?? []).filter((c) => kind === "contato_equipe" || !c.opted_out_at);
  const { contactVars, renderTemplate } = await import("@/lib/templates");
  const vars = await contactVars(client.id, allowed.map((c) => c.id));
  const who = await myName(supabase, client.id);
  const { error } = await supabase.from("crm_tasks").insert(
    allowed.map((c) => ({ client_id: client.id, contact_id: c.id, kind, reason: val(form, "reason", 120), message: template ? renderTemplate(template, vars.get(c.id) ?? {}) : null, created_by_name: who })),
  );
  const skipped = (contacts?.length ?? 0) - allowed.length;
  back(client.slug, to, error ? "Não foi possível criar a fila." : `${allowed.length} ${kind === "mensagem_ia" ? "mensagem(ns) na fila da Naya" : "lembrete(s) para a equipe"}${skipped ? `. ${skipped} cliente(s) pediram para não receber mensagens.` : "."}`);
}

export async function updateTask(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  const status = val(form, "status") === "cancelada" ? "cancelada" : "feita";
  await supabase.from("crm_tasks").update({ status, done_at: new Date().toISOString(), done_by_name: await myName(supabase, client.id) }).eq("id", val(form, "id")).eq("client_id", client.id);
  back(client.slug, val(form, "back") ?? "radar?aba=fila", status === "feita" ? "Marcado como feito." : "Cancelado.");
}

export async function saveFilter(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  const list = (key: string) => form.getAll(key).map(String).filter(Boolean);
  const conditions = Object.fromEntries(
    Object.entries({
      pipeline_stage_in: list("pipeline_stage_in"),
      temperature_in: list("temperature_in"),
      channel_in: list("channel_in"),
      tags_any: (val(form, "tags_any") ?? "").split(",").map((t) => t.trim()).filter(Boolean),
      assigned_to: val(form, "assigned_to") ?? undefined,
      days_since_activity_gte: numVal(form, "days_since_activity_gte"),
      days_since_activity_lte: numVal(form, "days_since_activity_lte"),
      days_since_purchase_gte: numVal(form, "days_since_purchase_gte"),
      purchases_gte: numVal(form, "purchases_gte"),
      revenue_gte: numVal(form, "revenue_gte"),
      days_to_birthday_lte: numVal(form, "days_to_birthday_lte"),
    }).filter(([, v]) => (Array.isArray(v) ? v.length : v !== undefined)),
  );
  const name = val(form, "name", 80);
  if (!name) back(client.slug, "radar", "Dê um nome ao filtro.");
  const { data } = await supabase.from("crm_filters")
    .insert({ client_id: client.id, name, conditions, message_template: val(form, "message_template", 2000), created_by_name: await myName(supabase, client.id) }).select("id");
  back(client.slug, data?.length ? `radar?filtro=${data[0].id}` : "radar", data?.length ? "Filtro criado." : "Não foi possível criar o filtro.");
}

export async function deleteFilter(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  await supabase.from("crm_filters").delete().eq("id", val(form, "id")).eq("client_id", client.id);
  back(client.slug, "radar", "Filtro removido.");
}

const PURPOSES = ["boas_vindas", "confirmacao", "lembrete", "aniversario", "retorno", "reativacao", "pos_atendimento", "nps", "geral"];
export async function saveTemplate(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  const id = val(form, "id");
  const row = {
    name: val(form, "name", 80) ?? "Modelo", body: val(form, "body", 2000) ?? "",
    purpose: PURPOSES.includes(val(form, "purpose") ?? "") ? val(form, "purpose")! : "geral",
    category: val(form, "category") === "marketing" ? "marketing" : "utilidade",
    updated_by: await myName(supabase, client.id), updated_at: new Date().toISOString(),
  };
  if (!row.body) back(client.slug, "radar?aba=modelos", "Escreva o texto do modelo.");
  // Mudou o texto: volta para rascunho (precisa de nova aprovação da Meta para sair fora da conversa).
  const { error } = id
    ? await supabase.from("message_templates").update({ ...row, status: "rascunho" }).eq("id", id).eq("client_id", client.id)
    : await supabase.from("message_templates").insert({ ...row, client_id: client.id });
  back(client.slug, "radar?aba=modelos", error ? "Não foi possível salvar (já existe um modelo com esse nome?)." : "Modelo salvo.");
}

export async function deleteTemplate(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  await supabase.from("message_templates").update({ active: false }).eq("id", val(form, "id")).eq("client_id", client.id);
  back(client.slug, "radar?aba=modelos", "Modelo excluído.");
}

// Dados de relacionamento do cliente (aniversário, etiquetas, responsável, temperatura, e-mail, recebe mensagens).
export async function updateContactProfile(form: FormData) {
  const { supabase, client } = await formContext(form, "clientes");
  const id = val(form, "id");
  const temp = val(form, "temperature");
  const email = val(form, "email", 120)?.toLowerCase() ?? null;
  const optOut = form.get("opt_out") === "on";
  const { data: before } = await supabase.from("contacts").select("opted_out_at").eq("id", id).eq("client_id", client.id).maybeSingle();
  const { data } = await supabase.from("contacts").update({
    assigned_to: val(form, "assigned_to", 80),
    tags: (val(form, "tags", 300) ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
    birthday: /^\d{4}-\d{2}-\d{2}$/.test(val(form, "birthday") ?? "") ? val(form, "birthday") : null,
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    temperature: temp && ["quente", "morno", "frio"].includes(temp) ? temp : null,
    notes: val(form, "notes", 1000),
    opted_out_at: optOut ? before?.opted_out_at ?? new Date().toISOString() : null,
  }).eq("id", id).eq("client_id", client.id).select("id");
  back(client.slug, `clientes/${id}`, data?.length ? "Cliente atualizado." : "Não foi possível atualizar o cliente.");
}
