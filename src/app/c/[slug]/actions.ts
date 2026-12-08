"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { bookingConfig, daySlots, type Slot } from "@/lib/booking";
import { dayAvailability, type DayAvailability } from "@/lib/day-availability";
import { LEGACY_CHANNEL_NOTICE, isLegacyChannel } from "@/lib/channels";
import { cleanCpf } from "@/lib/cnpj";
import { CONTACT_PHOTO_BUCKET, deleteContactAndFiles } from "@/lib/contact-deletion";
import { loadContactPool, resolveContact } from "@/lib/contact-resolve";
import { deliverToChannel } from "@/lib/core";
import { fromCsv } from "@/lib/csv";
import { normKey } from "@/lib/export-columns";
import { INVITE_WINDOW_MESSAGE, isInsideInviteWindow } from "@/lib/invite-window";
import { learnFromStaff } from "@/lib/learning";
import { getClientBySlug, getUser, hasPerm, myPerms } from "@/lib/data";
import { MODULE_OFF_MESSAGE } from "@/lib/module-access";
import { permBlockedByModule } from "@/lib/module-access-data";
import { ownMediaUrl } from "@/lib/media";
import { setConversationUnread, type UnreadResult } from "@/lib/conversation-unread";
import { PIPELINE_PAGE, listRows } from "@/lib/radar";
import { openWhatsappConversation, sendReplyViaConversation } from "@/lib/nps-reply-data";
import { decidePendingAction } from "@/lib/pending-actions";
import { draftReply, type DraftResult } from "@/lib/reply-draft";
import { translate } from "@/lib/translate";
import { normalizeBrPhone } from "@/lib/phone";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

// Ações do painel. Todas usam a sessão de quem está logado: as regras de acesso do banco decidem quem pode.

// Horários livres de verdade para a tela de marcar horário (a mesma conta da página pública de agendamento).
export async function availableSlots(slug: string, offeringId: string, day: string, professionalId: string): Promise<Slot[]> {
  if (!offeringId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "agenda")) return [];
  const cfg = await bookingConfig(slug);
  if (!cfg) return [];
  return daySlots(cfg, offeringId, day, professionalId || null, null);
}

// Horários livres do dia por profissional, para a tela de marcar horário. "" em serviço ou profissional = todos.
export async function dayAvailabilityAction(slug: string, offeringId: string, day: string, professionalId: string): Promise<DayAvailability> {
  const empty: DayAvailability = { groups: [], reason: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return empty;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "agenda")) return empty;
  const cfg = await bookingConfig(slug);
  return cfg ? dayAvailability(cfg, day, offeringId, professionalId) : empty;
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function assumeConversation(slug: string, id: string) {
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  await (await createClient()).from("conversations").update({ status: "humano", assignee: user.id, handoff_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}`, "layout");
}

// Marcar como não lida (ou voltar a lida). Devolve o resultado para a tela mostrar o erro, sem sucesso falso.
export async function markConversationUnread(slug: string, id: string, unread: boolean): Promise<UnreadResult> {
  const client = await getClientBySlug(slug);
  const r = await setConversationUnread(await createClient(), client.id, id, unread);
  if (r.ok) revalidatePath(`/c/${slug}`, "layout");
  return r;
}

export async function returnToAi(slug: string, id: string) {
  const client = await getClientBySlug(slug);
  await (await createClient()).from("conversations").update({ status: "ia", assignee: null, summary: null }).eq("id", id).eq("client_id", client.id); // o resumo da passagem já foi usado
  revalidatePath(`/c/${slug}`, "layout");
}

export async function closeConversation(slug: string, id: string, form: FormData) {
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const reason = str(form, "reason").slice(0, 60);
  const { data: ok } = reason ? await supabase.from("close_reasons").select("name").eq("client_id", client.id).eq("name", reason).maybeSingle() : { data: null };
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  await supabase.from("conversations").update({ status: "encerrada", close_reason: ok?.name ?? null, closed_by_name: (me as string | null) ?? "Equipe" }).eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}`, "layout");
}

// Nota interna: só a equipe vê (o banco grava o autor).
export async function addNote(slug: string, id: string, form: FormData) {
  const body = str(form, "body").slice(0, 2000);
  if (!body) return;
  const client = await getClientBySlug(slug);
  await (await createClient()).from("conversation_notes").insert({ client_id: client.id, conversation_id: id, body });
  revalidatePath(`/c/${slug}/conversas`);
}

export async function deleteNote(slug: string, noteId: string) {
  const client = await getClientBySlug(slug);
  await (await createClient()).from("conversation_notes").delete().eq("id", noteId).eq("client_id", client.id);
  revalidatePath(`/c/${slug}/conversas`);
}

// A conversa é de um canal LEGADO (encerrado)? Então só consulta: a resposta da equipe não é gravada nem enviada.
async function onLegacyChannel(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, channelId: string): Promise<boolean> {
  const { data } = await supabase.from("channels").select("kind").eq("id", channelId).eq("client_id", clientId).maybeSingle();
  return isLegacyChannel(data?.kind);
}

// Resposta da equipe, com a assinatura de quem respondeu (se ligada). Sai pelo canal quando ele está conectado de verdade.
// F77: rascunho de resposta pela IA da empresa. Só devolve o texto para o campo de resposta; quem envia é o atendente, por replyAsStaff.
// Mesma barreira do envio (permissão de Conversas) e a conversa precisa ser desta empresa; draftReply usa o cliente de serviço filtrando por client_id.
export async function suggestReply(slug: string, id: string): Promise<DraftResult> {
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "conversas" });
  if (allowed !== true) return { ok: false, error: "Sem permissão para responder conversas." };
  const { data: conv } = await supabase.from("conversations").select("id, channel_id").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!conv) return { ok: false, error: "Conversa não encontrada." };
  if (await onLegacyChannel(supabase, client.id, conv.channel_id)) return { ok: false, error: LEGACY_CHANNEL_NOTICE };
  return draftReply(client, conv.id);
}

export async function replyAsStaff(slug: string, id: string, form: FormData) {
  const text = str(form, "body").slice(0, 4000);
  if (!text) return;
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  const supabase = await createClient();
  // Quem responde ao cliente precisa da permissão de Conversas: o envio abaixo usa o cliente de serviço (sem RLS), então a barreira tem de estar aqui.
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "conversas" });
  if (allowed !== true) return;
  const { data: conv } = await supabase.from("conversations").select("id, channel_id, status").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!conv) return;
  if (await onLegacyChannel(supabase, client.id, conv.channel_id)) return; // canal encerrado (Telegram): conversa só para consulta, nada é gravado nem enviado
  const meta = (user.user_metadata ?? {}) as { signature?: string; full_name?: string };
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const signature = (meta.signature || meta.full_name || (me as string | null) || "").trim();
  // Conversa em outro idioma: a equipe escreve em português e o cliente recebe traduzido (o painel guarda o original).
  const to = str(form, "translate_to").slice(0, 12);
  const translated = to && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$|^auto$/.test(to) && to !== "auto"
    ? (await translate({ clientId: client.id, conversationId: id, texts: [text], to, from: "pt" }))?.texts[0] ?? null
    : null;
  // Assinatura não é mais opcional por mensagem: se o perfil tem assinatura ligada, assina sempre.
  const sign = (t: string) => (signature ? `*${signature}:*\n${t}` : t);
  const body = sign(translated ?? text);
  const now = new Date().toISOString();
  // Imagem de resposta rápida: só link da pasta da própria empresa.
  const image = ownMediaUrl(str(form, "image_url"), client.id);
  const { data: saved } = await supabase.from("messages").insert({
    client_id: client.id, conversation_id: id, channel_id: conv.channel_id, direction: "out", author: "equipe", author_user: user.id, body, created_at: now,
    ...(image ? { kind: "imagem", media_path: image } : {}), ...(translated ? { translation: sign(text), payload: { lang_code: to } } : {}),
  }).select("id").single();
  // Canal conectado de verdade (ex.: Telegram): a resposta sai para o cliente. Canal de exemplo: fica só no painel.
  const sent = await deliverToChannel(client.id, id, { text: body, imageUrl: image }, undefined, { reactive: true, humanAgent: true }); // resposta humana ao contato da conversa (reactive: sem modo teste; o destino sai da conversa, no servidor)
  // A resposta da equipe pode virar sugestão em "Ensine a Naya" (o dono aprova antes de valer).
  if (!image) after(() => learnFromStaff({ clientId: client.id, conversationId: id, answer: text }).catch(() => undefined));
  // Recusa do canal (janela fechada, Meta recusou): o motivo fica na mensagem e aparece no painel (DeliveryMark), junto do "falhou".
  if (sent && saved) await supabase.from("messages").update(sent.ok ? { external_id: sent.externalId } : { delivery_status: "falhou", payload: { ...(translated ? { lang_code: to } : {}), delivery_error: sent.error.slice(0, 300) } }).eq("id", saved.id);
  await supabase.from("conversations").update({ last_message_at: now, status: "humano", assignee: user.id }).eq("id", id);
  // Resposta que veio do botão "WhatsApp" de uma avaliação: o retorno só conta quando o canal aceitou a mensagem.
  if (sent?.ok) await registerSatisfactionReturn(supabase, client.id, conv, str(form, "nps_ref"), text, (me as string | null) ?? "Equipe");
  revalidatePath(`/c/${slug}`, "layout");
}

// "nps:<id>" (avaliação do NPS) ou "survey:<id>" (pesquisa personalizada). Só vale se a avaliação for do mesmo contato da
// conversa e ainda não tiver retorno (nunca sobrescreve um retorno anterior).
async function registerSatisfactionReturn(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, conv: { id: string }, ref: string, text: string, who: string) {
  const m = ref.match(/^(nps|survey):([0-9a-f-]{36})$/);
  if (!m) return;
  const { data: c } = await supabase.from("conversations").select("contact_id").eq("id", conv.id).eq("client_id", clientId).maybeSingle();
  if (!c) return;
  const patch = { reply_text: text, replied_at: new Date().toISOString(), replied_by_name: who };
  if (m[1] === "nps") {
    await supabase.from("nps_responses").update({ ...patch, reply_channel: "whatsapp" }).eq("id", m[2]).eq("client_id", clientId).eq("contact_id", c.contact_id).is("replied_at", null);
  } else {
    const { data: invites } = await supabase.from("survey_invites").select("response_id").eq("client_id", clientId).eq("contact_id", c.contact_id).eq("response_id", m[2]).limit(1);
    if (invites?.length) await supabase.from("survey_responses").update({ ...patch, reply_channel: "fila" }).eq("id", m[2]).eq("client_id", clientId).is("replied_at", null);
  }
}

// Áudio gravado pela equipe (o arquivo já está na pasta privada da empresa; aqui só registra a mensagem).
export async function sendStaffAudio(slug: string, id: string, path: string, seconds: number): Promise<{ ok: boolean; error?: string }> {
  const [user, client] = await Promise.all([getUser(), getClientBySlug(slug)]);
  if (!path.startsWith(`${client.id}/${id}/`) || !/^[\w/-]+\.(webm|ogg|m4a)$/.test(path)) return { ok: false, error: "Arquivo inválido." };
  const supabase = await createClient();
  // F67: mesma barreira da resposta por texto. O envio ao canal usa o cliente de serviço (sem RLS), então a permissão é conferida aqui.
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "conversas" });
  if (allowed !== true) return { ok: false, error: "Sem permissão para responder conversas." };
  const { data: conv } = await supabase.from("conversations").select("id, channel_id").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!conv) return { ok: false, error: "Conversa não encontrada." };
  if (await onLegacyChannel(supabase, client.id, conv.channel_id)) return { ok: false, error: LEGACY_CHANNEL_NOTICE };
  const secs = Math.max(0, Math.min(600, Math.round(Number(seconds) || 0)));
  const now = new Date().toISOString();
  const { data: saved, error } = await supabase.from("messages").insert({
    client_id: client.id, conversation_id: id, channel_id: conv.channel_id, direction: "out", author: "equipe", author_user: user.id,
    kind: "audio", media_path: path, body: `🎤 Áudio (${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")})`, created_at: now,
  }).select("id").single();
  if (error) return { ok: false, error: "Não foi possível registrar o áudio." };
  // Canal conectado de verdade (ex.: Telegram): o áudio sai para o cliente.
  const { data: file } = await supabase.storage.from("conversas").download(path);
  if (file) {
    const ext = path.split(".").pop() ?? "webm";
    const mime = ext === "m4a" ? "audio/mp4" : ext === "ogg" ? "audio/ogg" : "audio/webm";
    const sent = await deliverToChannel(client.id, id, { text: "", audio: { data: new Uint8Array(await file.arrayBuffer()), mime, filename: `audio.${ext}` } }, undefined, { reactive: true, humanAgent: true });
    if (sent && saved) await supabase.from("messages").update(sent.ok ? { external_id: sent.externalId } : { delivery_status: "falhou", payload: { delivery_error: sent.error.slice(0, 300) } }).eq("id", saved.id);
    if (sent && !sent.ok) return { ok: false, error: `O áudio ficou no painel, mas o canal não aceitou o envio. ${sent.error}` };
  }
  await supabase.from("conversations").update({ last_message_at: now, status: "humano", assignee: user.id }).eq("id", id);
  revalidatePath(`/c/${slug}`, "layout");
  return { ok: true };
}

// Link da pesquisa de satisfação para um contato (ligado ao último atendimento e à última conversa dele).
export async function createNpsInvite(slug: string, contactId: string) {
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  // Mesma regra do envio automático: nenhum convite de pesquisa nos 30 dias seguintes a outro (manual ou automático).
  const blocked = await isInsideInviteWindow(supabase, client.id, contactId).catch(() => null);
  if (blocked !== false) {
    const msg = blocked ? INVITE_WINDOW_MESSAGE : "Não foi possível conferir o intervalo entre pesquisas. Tente de novo.";
    redirect(`/c/${slug}/contatos/${contactId}?aviso=${encodeURIComponent(msg)}`);
  }
  const [{ data: appt }, { data: conv }, { data: me }] = await Promise.all([
    supabase.from("appointments").select("id, professional_id").eq("client_id", client.id).eq("contact_id", contactId).eq("status", "compareceu").order("starts_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("conversations").select("id, channels:channels!conversations_channel_id_fkey(kind)").eq("client_id", client.id).eq("contact_id", contactId).order("last_message_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.rpc("my_name", { target: client.id }),
  ]);
  const { data, error } = await supabase.from("nps_invites").insert({
    client_id: client.id, contact_id: contactId, appointment_id: appt?.id ?? null, professional_id: appt?.professional_id ?? null,
    conversation_id: conv?.id ?? null, channel: (conv?.channels as unknown as { kind: string } | null)?.kind ?? null, created_by_name: (me as string | null) ?? "Equipe",
  }).select("token").maybeSingle();
  // Sem erro e sem linha: o banco descartou o convite (outra pesquisa entrou na janela de 30 dias ao mesmo tempo).
  if (!error && !data) redirect(`/c/${slug}/contatos/${contactId}?aviso=${encodeURIComponent(INVITE_WINDOW_MESSAGE)}`);
  redirect(`/c/${slug}/contatos/${contactId}?${error || !data ? `aviso=${encodeURIComponent("Não foi possível criar o link da pesquisa.")}` : `pesquisa=${data.token}`}`);
}

// Etiquetas do contato direto da conversa (o banco confere se a pessoa atende conversas desta empresa).
export async function setConversationTags(slug: string, contactId: string, tags: string[]): Promise<{ ok: true; tags: string[] } | { ok: false }> {
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("id").eq("id", contactId).eq("client_id", client.id).maybeSingle();
  if (!c) return { ok: false };
  const { data, error } = await supabase.rpc("set_contact_tags", { contact: contactId, new_tags: (Array.isArray(tags) ? tags : []).map(String).slice(0, 20) });
  if (error) return { ok: false };
  revalidatePath(`/c/${slug}/conversas`);
  return { ok: true, tags: (data as string[] | null) ?? [] };
}

// Exclusão de contato (LGPD, F08): só com a permissão excluir_contatos e digitando EXCLUIR. O banco apaga numa transação (delete_contact) e
// preserva as conversas; depois o servidor remove a foto do Storage. Não existe outro caminho de exclusão de contato.
export async function deleteContact(slug: string, contactId: string, confirmation: string): Promise<{ ok: false; message: string }> {
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "excluir_contatos")) return { ok: false, message: "Você não tem permissão para excluir contatos." };
  if (confirmation.trim().toUpperCase() !== "EXCLUIR") return { ok: false, message: "Digite EXCLUIR para confirmar." };
  const session = await createClient();
  const admin = createAdminClient();
  const r = await deleteContactAndFiles({
    rpc: async (id) => { const { data, error } = await session.rpc("delete_contact", { target: id }); return { data, error }; },
    removeFiles: async (paths) => { const { error } = await admin.storage.from(CONTACT_PHOTO_BUCKET).remove(paths); return { error }; },
    saveResult: async (logId, result) => { await admin.from("contact_deletion_log").update({ result }).eq("id", logId).eq("client_id", client.id); },
  }, client.id, contactId);
  if (!r.ok) return r;
  revalidatePath(`/c/${slug}`, "layout");
  redirect(`/c/${slug}/contatos?aviso=${encodeURIComponent(r.notice)}`);
}

export async function deleteMemory(slug: string, contactId: string, id: string) {
  const client = await getClientBySlug(slug);
  await (await createClient()).from("contact_memory").delete().eq("id", id).eq("client_id", client.id);
  revalidatePath(`/c/${slug}/contatos/${contactId}`);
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
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm });
  if (!allowed) back(slug, val(form, "back") ?? "", "Seu perfil não permite essa ação.");
  // Módulo comercial desligado (enforcement = on): a permissão não basta. Vale para toda ação que passa por aqui (hoje, só a Agenda é módulo).
  if (await permBlockedByModule(client.id, perm, `action:${perm}`)) back(slug, val(form, "back") ?? "", MODULE_OFF_MESSAGE);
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
    // Mesmo telefone = mesma pessoa (usa o cadastro que já existe); nome parecido sem outro dado igual cria um cadastro marcado para conferir.
    const r = await resolveContact(admin, client.id, { name: newName, phone, source: "outro" }, { origin: "atendente", onStrong: "reutilizar", confirmed: true, actorName: await myName(supabase, client.id) }).catch(() => null);
    contactId = r?.contact?.id ?? null;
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

// Confirma ou recusa um pedido de agendamento/desmarcação que a IA fez pelo MCP (achado de segurança IA-01):
// a empresa e a permissão de Agenda são conferidas de novo aqui, na hora da decisão — nunca reaproveita a
// checagem de quando o pedido foi feito. Executa exatamente os parâmetros gravados no pedido.
async function decide(form: FormData, decision: "aprovada" | "recusada") {
  const { supabase, client } = await formContext(form, "agenda");
  const to = val(form, "back") ?? "agenda";
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const r = await decidePendingAction({ supabase, client }, val(form, "id") ?? "", decision, (me as string | null) ?? null);
  back(client.slug, to, r.message);
}
export async function confirmPendingAction(form: FormData) {
  await decide(form, "aprovada");
}
export async function rejectPendingAction(form: FormData) {
  await decide(form, "recusada");
}

// Resposta a quem avaliou: centralizada em dois jeitos, sempre pelo mesmo lugar por onde a empresa já fala com o
// cliente — pelo canal da conversa (sai de verdade pelo canal conectado) ou por e-mail.
export async function replyNps(form: FormData) {
  const { supabase, client } = await formContext(form, "nps");
  const to = val(form, "back") ?? "nps";
  const mode = val(form, "mode");
  const surveyId = val(form, "survey_id") ?? "";
  const message = val(form, "message", 2000);
  if (!message) back(client.slug, to, "Escreva a mensagem.");
  if (!["fila", "whatsapp", "email"].includes(mode ?? "")) back(client.slug, to, "Escolha como responder.");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const { data: resp } = await supabase.from("nps_responses").select("contact_id, conversation_id").eq("id", surveyId).eq("client_id", client.id).maybeSingle();
  // E-mail digitado na hora fica salvo no contato de quem avaliou.
  const newEmail = val(form, "new_email", 120)?.toLowerCase() ?? null;
  if (resp?.contact_id && newEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
    await createAdminClient().from("contacts").update({ email: newEmail }).eq("id", resp.contact_id).eq("client_id", client.id);
  }
  if (mode === "whatsapp") {
    // O retorno só é registrado quando a mensagem sair de verdade, em Conversas (replyAsStaff, pelo "ref").
    const [{ data: allowed }, user] = await Promise.all([supabase.rpc("has_perm", { target: client.id, perm: "conversas" }), getUser()]);
    if (allowed !== true) back(client.slug, to, "O seu perfil não tem acesso a Conversas, onde a mensagem é enviada.");
    const opened = await openWhatsappConversation(client.id, resp?.contact_id ?? null, user.id);
    if (!opened.ok) back(client.slug, to, opened.error);
    redirect(`/c/${client.slug}/conversas?${new URLSearchParams({ c: opened.conversationId, texto: message, ref: `nps:${surveyId}` })}`);
  }
  if (mode === "fila") {
    // Canal da conversa: só registra como respondida se o canal aceitou o envio (o WhatsApp recusa texto livre depois de 24h).
    const sent = await sendReplyViaConversation(supabase, { clientId: client.id, conversationId: resp?.conversation_id ?? null, contactId: resp?.contact_id ?? null, message });
    if (!sent.ok) back(client.slug, to, sent.error);
  }
  const { error } = await supabase.from("nps_responses").update({
    reply_text: message, reply_channel: mode === "email" ? "email" : "painel",
    replied_at: new Date().toISOString(), replied_by_name: (me as string | null) ?? "Equipe",
  }).eq("id", surveyId).eq("client_id", client.id);
  if (mode === "fila") revalidatePath(`/c/${client.slug}/conversas`, "layout");
  back(client.slug, to, error ? "Não foi possível registrar a resposta." : mode === "fila" ? "Resposta enviada pelo canal da conversa." : "Resposta registrada.");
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
  // R2/R3 (docs/DESENHO_RADAR_CAMPANHAS.md): o Radar só cria lembretes para a equipe. Envio em massa é só pelo criador de campanhas.
  const kind = "contato_equipe";
  const template = val(form, "message", 2000) ?? "";
  if (!ids.length) back(client.slug, to, "Selecione pelo menos um cliente.");
  const { data: contacts } = await supabase.from("contacts").select("id").eq("client_id", client.id).in("id", ids);
  const allowed = contacts ?? [];
  const { contactVars, renderTemplate } = await import("@/lib/templates");
  const vars = await contactVars(client.id, allowed.map((c) => c.id), { referral: /\{(link_indicacao|recompensa|presente_amigo|painel_indicacao)\}/.test(template) });
  const who = await myName(supabase, client.id);
  const { error } = await supabase.from("crm_tasks").insert(
    allowed.map((c) => ({ client_id: client.id, contact_id: c.id, kind, reason: val(form, "reason", 120), message: template ? renderTemplate(template, vars.get(c.id) ?? {}) : null, created_by_name: who })),
  );
  back(client.slug, to, error ? "Não foi possível criar os lembretes." : `${allowed.length} ${plural(allowed.length, "lembrete", "lembretes")} para a equipe.`);
}

export async function updateTask(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  const status = val(form, "status") === "cancelada" ? "cancelada" : "feita";
  await supabase.from("crm_tasks").update({ status, done_at: new Date().toISOString(), done_by_name: await myName(supabase, client.id) }).eq("id", val(form, "id")).eq("client_id", client.id);
  back(client.slug, val(form, "back") ?? "radar?aba=fila", status === "feita" ? "Marcado como feito." : "Cancelado.");
}

export async function saveFilter(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  // Condições do EVO (H1 e H2): a de dívida só entra para quem tem a permissão campanhas (o dono tem todas), mesmo que o formulário traga o campo. O banco também só mostra a dívida a essas pessoas.
  const evoActive = val(form, "evo_active");
  const { data: canDebtRaw } = await supabase.rpc("has_perm", { target: client.id, perm: "campanhas" });
  const canDebt = canDebtRaw === true;
  const evoDays = (key: string) => { const n = numVal(form, key); return n !== undefined && n >= 0 && n <= 3650 ? Math.floor(n) : undefined; };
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
      days_since_attendance_gte: numVal(form, "days_since_attendance_gte"),
      visits_gte: numVal(form, "visits_gte"),
      days_to_birthday_lte: numVal(form, "days_to_birthday_lte"),
      created_within_days: numVal(form, "created_within_days"),
      created_before_days: numVal(form, "created_before_days"),
      evo_active: evoActive === "ativo" ? true : evoActive === "inativo" ? false : undefined,
      evo_contract_days_lte: evoDays("evo_contract_days_lte"),
      evo_days_since_access_gte: evoDays("evo_days_since_access_gte"),
      evo_debt: canDebt && form.get("evo_debt") === "on" ? true : undefined,
    }).filter(([, v]) => (Array.isArray(v) ? v.length : v !== undefined)),
  );
  const name = val(form, "name", 80);
  if (!name) back(client.slug, "radar", "Dê um nome ao filtro.");
  const { data } = await supabase.from("crm_filters")
    .insert({ client_id: client.id, name, conditions, message_template: val(form, "message_template", 2000), created_by_name: await myName(supabase, client.id) }).select("id");
  // R1: vindo de uma campanha em rascunho, o filtro novo já fica escolhido e a pessoa volta ao passo 3 dela.
  const campaignId = val(form, "campanha");
  if (data?.length && campaignId && /^[0-9a-f-]{36}$/.test(campaignId)) {
    const { data: chosen } = await supabase.from("campaigns").update({ audience: { type: "filtro", filter_id: data[0].id }, updated_at: new Date().toISOString() })
      .eq("id", campaignId).eq("client_id", client.id).eq("status", "rascunho").select("id");
    if (chosen?.length) {
      revalidatePath(`/c/${client.slug}/campanhas/criador`, "layout");
      redirect(`/c/${client.slug}/campanhas/criador/${campaignId}?passo=3&aviso=${encodeURIComponent("Filtro criado e escolhido para esta campanha.")}`);
    }
  }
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
    image_url: ownMediaUrl(val(form, "image_url", 500), client.id),
    updated_by: await myName(supabase, client.id), updated_at: new Date().toISOString(),
  };
  if (!row.body) back(client.slug, "campanhas/modelos", "Escreva o texto do modelo.");
  // Mudou o texto: volta para rascunho (precisa de nova aprovação da Meta para sair fora da conversa).
  const { error } = id
    ? await supabase.from("message_templates").update({ ...row, status: "rascunho" }).eq("id", id).eq("client_id", client.id)
    : await supabase.from("message_templates").insert({ ...row, client_id: client.id });
  back(client.slug, "campanhas/modelos", error ? "Não foi possível salvar (já existe um modelo com esse nome?)." : "Modelo salvo.");
}

export async function deleteTemplate(form: FormData) {
  const { supabase, client } = await formContext(form, "radar");
  await supabase.from("message_templates").update({ active: false }).eq("id", val(form, "id")).eq("client_id", client.id);
  back(client.slug, "campanhas/modelos", "Modelo excluído.");
}

// Cadastro manual de um lead ou cliente direto no painel (sem passar pela conversa).
export async function createContact(form: FormData) {
  const { supabase, client } = await formContext(form, "clientes");
  const name = val(form, "name", 80);
  if (!name) back(client.slug, "contatos", "Escreva o nome.");
  const rawPhone = val(form, "phone");
  const phone = rawPhone ? normalizeBrPhone(rawPhone) : null;
  if (rawPhone && !phone) back(client.slug, "contatos", "Confira o WhatsApp, com DDD (ex.: 11 98765-4321).");
  const rawEmail = val(form, "email", 120)?.toLowerCase() ?? null;
  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) back(client.slug, "contatos", "E-mail inválido.");
  const rawCpf = val(form, "cpf", 20);
  const cpf = rawCpf ? cleanCpf(rawCpf) : null;
  if (rawCpf && !cpf) back(client.slug, "contatos", "CPF inválido: confira os números.");
  // Identidade única: telefone, e-mail ou CPF iguais = mesma pessoa (não cria outro); nome parecido pede confirmação.
  const confirmed = form.get("outra_pessoa") === "on";
  // F61: cadastro feito pela equipe não é aceite da pessoa (o aceite entra quando ela mesma escrever).
  const r = await resolveContact(createAdminClient(), client.id, { name, phone, email: rawEmail, cpf, source: "outro" }, { origin: "atendente", confirmed, actorName: await myName(supabase, client.id) }).catch(() => null);
  if (!r) back(client.slug, "contatos", "Não foi possível criar o contato.");
  const dupName = (m: { candidate: { name: string | null } }) => m.candidate.name ?? "contato sem nome";
  if (r!.decision === "bloquear") {
    const m = r!.matches.find((x) => x.strength === "forte")!;
    back(client.slug, `contatos/${m.candidate.id}`, `Esta pessoa já está cadastrada (${dupName(m)}): mesmo ${m.reasons.join(" e ")}. Abrimos a ficha dela, em vez de criar outro contato.`);
  }
  if (r!.decision === "confirmar") {
    const names = r!.matches.slice(0, 3).map(dupName).join(", ");
    back(client.slug, "contatos", `Pode ser a mesma pessoa de: ${names}. Se for outra pessoa, preencha de novo e marque “É outra pessoa, criar mesmo assim”.`);
  }
  revalidatePath(`/c/${client.slug}`, "layout");
  redirect(`/c/${client.slug}/contatos/${r!.contact!.id}?aviso=${encodeURIComponent("Contato criado.")}`);
}

// AAAA-MM-DD ou DD/MM/AAAA; qualquer outra coisa (ou vazio) vira "sem data" em vez de dar erro na linha inteira.
function parseBirthday(v: string | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}
const IMPORT_LIMIT = 500;

// Importação de contatos por planilha (CSV baixado no modelo de "Importar contatos", preenchido no Excel ou no Google Planilhas), em dois passos:
// 1) PRÉVIA: lê o arquivo e mostra, linha a linha, o que vai acontecer — sem gravar nada; 2) IMPORTAR: grava, com as mesmas regras.
// Nunca atualiza quem já existe: telefone, e-mail ou CPF repetido (inclusive entre linhas da própria planilha) é só ignorado; nome parecido
// sem outro dado igual entra marcado "Conferir cadastro". Tudo passa por resolveContact (identidade única).
type ImportStatus = "novo" | "revisar" | "repetido" | "erro";
export type ImportPreviewRow = { line: number; name: string; phone: string | null; email: string | null; status: ImportStatus; reason: string };
export type ImportPreview =
  | { ok: true; total: number; novos: number; revisar: number; repetidos: number; erros: number; truncated: boolean; rows: ImportPreviewRow[] }
  | { ok: false; message: string };

async function runImport(form: FormData, dryRun: boolean): Promise<{ client: { id: string; slug: string }; result: ImportPreview }> {
  const { supabase, client } = await formContext(form, "clientes");
  const fail = (message: string) => ({ client, result: { ok: false as const, message } });
  const file = form.get("arquivo");
  if (!(file instanceof File) || !file.size) return fail("Escolha o arquivo da planilha (CSV) preenchida.");
  if (file.size > 2_000_000) return fail("Arquivo grande demais (máximo 2 MB).");
  const rows = fromCsv(await file.text());
  if (rows.length < 2) return fail("A planilha está vazia ou só tem o título das colunas.");
  const header = rows[0].map(normKey);
  const idx = (label: string) => header.indexOf(normKey(label));
  const iName = idx("Nome");
  if (iName === -1) return fail("A planilha precisa de uma coluna “Nome”. Baixe o modelo e não mude os títulos das colunas.");
  const iPhone = idx("Telefone"), iEmail = idx("E-mail"), iCpf = idx("CPF"), iBirthday = idx("Aniversário"), iCity = idx("Cidade"), iNeighborhood = idx("Bairro"), iTags = idx("Etiquetas");
  const cell = (r: string[], i: number) => (i === -1 ? "" : (r[i] ?? "").trim());

  const dataRows = rows.slice(1, 1 + IMPORT_LIMIT);
  const out: ImportPreviewRow[] = [];
  const admin = createAdminClient();
  const pool = await loadContactPool(admin, client.id); // enxerga também as repetições dentro da própria planilha
  const actorName = await myName(supabase, client.id);
  for (const [k, r] of dataRows.entries()) {
    const line = k + 2; // linha 1 = títulos
    const name = cell(r, iName).slice(0, 80);
    const phoneRaw = cell(r, iPhone), emailRaw = cell(r, iEmail).toLowerCase(), cpfRaw = cell(r, iCpf);
    const phone = phoneRaw ? normalizeBrPhone(phoneRaw) : null;
    const email = emailRaw && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw : null;
    const cpf = cpfRaw ? cleanCpf(cpfRaw) : null;
    const row = (status: ImportStatus, reason: string) => out.push({ line, name: name || "(sem nome)", phone: phone ?? (phoneRaw || null), email: email ?? (emailRaw || null), status, reason });
    if (!name) { row("erro", "sem nome"); continue; }
    if (phoneRaw && !phone) { row("erro", "telefone inválido (use DDD + número)"); continue; }
    if (emailRaw && !email) { row("erro", "e-mail inválido"); continue; }
    if (cpfRaw && !cpf) { row("erro", "CPF inválido"); continue; }
    const tags = cell(r, iTags).split(",").map((t) => t.trim().toLowerCase().slice(0, 30)).filter(Boolean).slice(0, 10);
    const birthday = parseBirthday(cell(r, iBirthday) || undefined);
    const res = await resolveContact(admin, client.id, {
      name, phone, email, cpf, birthday, tags, source: "importado", // F61: planilha não é aceite da pessoa
      extra: { city: cell(r, iCity).slice(0, 80) || null, neighborhood: cell(r, iNeighborhood).slice(0, 80) || null },
    }, { origin: "importacao", onPossible: "criar", pool, actorName, dryRun }).catch(() => null);
    if (!res) { row("erro", "não foi possível ler esta linha"); continue; }
    const who = (m: { candidate: { id: string; name: string | null } }) => (m.candidate.id.startsWith("linha-") ? `a linha ${m.candidate.id.slice(6)} da planilha` : m.candidate.name ?? "um contato sem nome");
    if (res.decision === "ignorar") {
      const m = res.matches.find((x) => x.strength === "forte")!;
      row("repetido", `já existe: ${who(m)} (mesmo ${m.reasons.join(" e ")})`);
      continue;
    }
    if (res.decision === "criar_para_revisar") row("revisar", `parecido com ${res.matches.slice(0, 2).map(who).join(", ")} — entra marcado “Conferir cadastro”`);
    else row("novo", "");
    // na prévia nada é gravado: guarda a linha no índice para as próximas linhas enxergarem a repetição dentro da planilha
    if (dryRun) pool.add({ id: `linha-${line}`, name, phone, email, cpf, birthday, needs_review: false, tags });
  }
  const count = (st: ImportStatus) => out.filter((x) => x.status === st).length;
  return { client, result: { ok: true, total: out.length, novos: count("novo"), revisar: count("revisar"), repetidos: count("repetido"), erros: count("erro"), truncated: rows.length - 1 > IMPORT_LIMIT, rows: out } };
}

// Passo 1: prévia (não grava nada).
export async function previewImportContacts(form: FormData): Promise<ImportPreview> {
  return (await runImport(form, true)).result;
}

// Passo 2: importa de verdade (mesmo arquivo, mesmas regras) e volta para Contatos com o resumo.
export async function importContacts(form: FormData) {
  const { client, result: r } = await runImport(form, false);
  if (!r.ok) back(client.slug, "contatos", r.message);
  revalidatePath(`/c/${client.slug}`, "layout");
  const parts = [`${r.novos + r.revisar} ${plural(r.novos + r.revisar, "contato importado", "contatos importados")}`];
  if (r.repetidos) parts.push(`${r.repetidos} já existiam (telefone, e-mail ou CPF repetido) e foram ignorados`);
  if (r.revisar) parts.push(`${r.revisar} com nome parecido com outro contato foram marcados “Conferir cadastro”`);
  if (r.erros) parts.push(`${r.erros} ${plural(r.erros, "linha", "linhas")} com erro (sem nome ou dado inválido) ${plural(r.erros, "foi ignorada", "foram ignoradas")}`);
  if (r.truncated) parts.push(`só as primeiras ${IMPORT_LIMIT} linhas foram lidas`);
  back(client.slug, "contatos", `${parts.join("; ")}.`);
}

// Dados de relacionamento do cliente (aniversário, endereço, etiquetas, responsável, temperatura, e-mail, recebe mensagens).
export async function updateContactProfile(form: FormData) {
  const { supabase, client } = await formContext(form, "clientes");
  const id = val(form, "id");
  const temp = val(form, "temperature");
  const stage = val(form, "pipeline_stage");
  const email = val(form, "email", 120)?.toLowerCase() ?? null;
  const optOut = form.get("opt_out") === "on";
  const rawCpf = val(form, "cpf", 20);
  const cpf = rawCpf ? cleanCpf(rawCpf) : null;
  if (rawCpf && !cpf) back(client.slug, `contatos/${id}`, "CPF inválido: confira os números.");
  const { data: before } = await supabase.from("contacts").select("opted_out_at").eq("id", id).eq("client_id", client.id).maybeSingle();
  const { data } = await supabase.from("contacts").update({
    assigned_to: val(form, "assigned_to", 80),
    tags: (val(form, "tags", 300) ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
    birthday: /^\d{4}-\d{2}-\d{2}$/.test(val(form, "birthday") ?? "") ? val(form, "birthday") : null,
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    cpf,
    temperature: temp && ["quente", "morno", "frio"].includes(temp) ? temp : null,
    pipeline_stage: stage && ["novo", "follow_up", "qualificado", "agendado", "cliente", "perdido"].includes(stage) ? stage : null,
    notes: val(form, "notes", 1000),
    cep: (val(form, "cep", 9) ?? "").replace(/\D/g, "").slice(0, 8) || null,
    street: val(form, "street", 160), street_number: val(form, "street_number", 20), complement: val(form, "complement", 80),
    neighborhood: val(form, "neighborhood", 80), city: val(form, "city", 80),
    opted_out_at: optOut ? before?.opted_out_at ?? new Date().toISOString() : null,
  }).eq("id", id).eq("client_id", client.id).select("id");
  back(client.slug, `contatos/${id}`, data?.length ? "Cliente atualizado." : "Não foi possível atualizar o cliente.");
}

const STAGES = ["novo", "follow_up", "qualificado", "agendado", "cliente", "perdido"];
const TEMPS = ["quente", "morno", "frio"];

// Mover um card no Pipeline do Radar na mão (arrastar entre colunas). "" volta para a etapa automática.
// Funil: próxima página de contatos de uma etapa (a tela carrega só as primeiras; o resto vem sob demanda, com as regras de acesso de quem está logado).
export async function loadPipelineStage(slug: string, stage: string, offset: number) {
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "radar") || !STAGES.includes(stage) || !Number.isInteger(offset) || offset < 0) return { ok: false as const, error: "Não foi possível carregar mais contatos." };
  try {
    const rows = await listRows(client.id, (q) => q.eq("pipeline_stage", stage), ["last_activity", false], PIPELINE_PAGE, undefined, offset);
    return { ok: true as const, rows: rows.map((r) => ({ id: r.id, name: r.name, channel: r.channel, temperature: r.temperature, nps_score: r.nps_score, last_activity: r.last_activity, visits: r.visits })) };
  } catch {
    return { ok: false as const, error: "Não foi possível carregar mais contatos." };
  }
}

export async function setPipelineStage(slug: string, contactId: string, stage: string) {
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "clientes")) return { ok: false as const };
  const value = STAGES.includes(stage) ? stage : null;
  const { error } = await (await createClient()).from("contacts").update({ pipeline_stage: value }).eq("id", contactId).eq("client_id", client.id);
  if (!error) revalidatePath(`/c/${slug}/radar`);
  return { ok: !error };
}

// Temperatura direto no card do Pipeline, sem abrir o cadastro completo. "" volta para a automática.
export async function setContactTemperature(slug: string, contactId: string, temperature: string) {
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "clientes")) return { ok: false as const };
  const value = TEMPS.includes(temperature) ? temperature : null;
  const { error } = await (await createClient()).from("contacts").update({ temperature: value }).eq("id", contactId).eq("client_id", client.id);
  if (!error) revalidatePath(`/c/${slug}/radar`);
  return { ok: !error };
}

// Conversa em outro idioma: traduz para o português as mensagens que ainda não têm tradução (para a equipe entender).
// "" marca as que já estavam em português (não traduz de novo).
export async function translateConversation(slug: string, id: string) {
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  // F58: traduzir grava nas mensagens (só com a permissão de Conversas): confere antes de gastar a tradução (paga pela Naya).
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "conversas" });
  if (allowed !== true) return;
  const { data: rows } = await supabase.from("messages").select("id, body, transcript").eq("client_id", client.id).eq("conversation_id", id)
    .is("translation", null).neq("author", "sistema").order("created_at", { ascending: false }).limit(60);
  const list = (rows ?? []).filter((m) => (m.transcript ?? m.body).trim());
  if (!list.length) return;
  const res = await translate({ clientId: client.id, conversationId: id, to: "pt", texts: list.map((m) => (m.transcript ?? m.body).replace(/^\*[^*\n]{1,80}:\*\n/, "")) });
  if (!res) return;
  await Promise.all(list.map((m, i) => supabase.from("messages")
    .update({ translation: (res.detectedAll[i] ?? "").toLowerCase().startsWith("pt") ? "" : res.texts[i] }).eq("id", m.id).eq("client_id", client.id)));
  revalidatePath(`/c/${slug}/conversas`);
}
