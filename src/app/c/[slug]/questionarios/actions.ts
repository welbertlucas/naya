"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { deliverToChannel, whyNotDelivered } from "@/lib/core";
import { sendEmail } from "@/lib/email";
import { emailSender } from "@/lib/questionnaire-sender";
import { sendQuestionnaire, type SendDeps, type SendResult } from "@/lib/questionnaire-send";
import { LIMITS, normalizeQuestions, publishError, sameContent } from "@/lib/questionnaire-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Ações do módulo Questionários (painel). Permissão "questionarios" (modelos, versões, envios); o banco também confere (RLS e funções).
// Respostas e aceites NÃO passam por aqui: entram pela página pública /q/[token] e só se leem com "questionarios_respostas".
// Nada neste arquivo registra o conteúdo de respostas em log.
const str = (form: FormData, key: string, max = 500) => String(form.get(key) ?? "").trim().slice(0, max);
async function context(slug: string) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "questionarios" });
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, allowed: allowed === true, who: (me as string | null) ?? "Equipe" };
}
function done(slug: string, path: string, message: string): never {
  revalidatePath(`/c/${slug}/questionarios`, "layout");
  redirect(`/c/${slug}/questionarios${path}${path.includes("?") ? "&" : "?"}aviso=${encodeURIComponent(message)}`);
}
const DENIED = "O seu perfil não tem acesso aos modelos de questionário.";

export async function createQuestionnaire(form: FormData) {
  const slug = str(form, "slug", 80);
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) done(slug, "", DENIED);
  const name = str(form, "name", LIMITS.name);
  if (!name) done(slug, "/novo", "Dê um nome ao questionário.");
  const { data, error } = await supabase.from("questionnaires").insert({
    client_id: client.id, name, description: str(form, "description", LIMITS.about) || null, required: form.get("required") === "on",
    sensitivity: form.get("saude") === "on" ? "saude" : "padrao", created_by_name: who,
  }).select("id").single();
  if (error || !data) done(slug, "/novo", "Não foi possível criar o questionário.");
  await supabase.from("questionnaire_versions").insert({ questionnaire_id: data.id, client_id: client.id, title: name, questions: [], created_by_name: who });
  done(slug, `/${data.id}`, "Questionário criado. Monte as perguntas e publique a primeira versão.");
}

// Garante o rascunho: se não existe, cria a partir da versão publicada atual (editar = começar uma nova versão).
async function ensureDraft(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, qid: string, who: string) {
  const { data: existing } = await supabase.from("questionnaire_versions").select("id").eq("questionnaire_id", qid).eq("status", "rascunho").maybeSingle();
  if (existing) return existing.id as string;
  const { data: q } = await supabase.from("questionnaires").select("name, current_version_id").eq("id", qid).eq("client_id", clientId).maybeSingle();
  const { data: cur } = q?.current_version_id
    ? await supabase.from("questionnaire_versions").select("title, intro, thank_you_text, questions, acceptance_required, acceptance_text").eq("id", q.current_version_id).maybeSingle()
    : { data: null };
  const { data: created } = await supabase.from("questionnaire_versions").insert({
    questionnaire_id: qid, client_id: clientId, created_by_name: who, title: cur?.title ?? q?.name ?? "", intro: cur?.intro ?? null,
    thank_you_text: cur?.thank_you_text ?? undefined, questions: cur?.questions ?? [], acceptance_required: cur?.acceptance_required ?? false, acceptance_text: cur?.acceptance_text ?? null,
  }).select("id").single();
  return (created?.id as string | undefined) ?? null;
}

// Salva o modelo (nome, obrigatório, sensível) e o rascunho (conteúdo da próxima versão). "publicar" também publica.
export async function saveQuestionnaire(form: FormData) {
  const slug = str(form, "slug", 80), qid = str(form, "id", 40), publish = str(form, "publicar", 5) === "1";
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) done(slug, "", DENIED);
  const name = str(form, "name", LIMITS.name);
  if (!name) done(slug, `/${qid}`, "Dê um nome ao questionário.");
  const { error: qError } = await supabase.from("questionnaires").update({
    name, description: str(form, "description", LIMITS.about) || null, required: form.get("required") === "on",
    sensitivity: form.get("saude") === "on" ? "saude" : "padrao", updated_at: new Date().toISOString(),
  }).eq("id", qid).eq("client_id", client.id);
  if (qError) done(slug, `/${qid}`, "Não foi possível salvar o questionário.");

  const draftId = await ensureDraft(supabase, client.id, qid, who);
  if (!draftId) done(slug, `/${qid}`, "Não foi possível preparar o rascunho.");
  let raw: unknown = [];
  try { raw = JSON.parse(str(form, "questions", 60000) || "[]"); } catch { raw = []; }
  const content = {
    title: str(form, "title", LIMITS.title), intro: str(form, "intro", LIMITS.intro) || null,
    thank_you_text: str(form, "thank_you_text", LIMITS.thanks) || "Obrigado! Recebemos as suas respostas.",
    questions: normalizeQuestions(raw), acceptance_required: form.get("acceptance_required") === "on",
    acceptance_text: str(form, "acceptance_text", LIMITS.acceptance) || null,
  };
  if (content.acceptance_required && !content.acceptance_text) {
    done(slug, `/${qid}`, "Escreva o texto do aceite ou desmarque “aceite obrigatório”. O resto não foi salvo.");
  }
  const { error } = await supabase.from("questionnaire_versions").update(content).eq("id", draftId);
  if (error) done(slug, `/${qid}`, "Não foi possível salvar o rascunho.");
  if (!publish) done(slug, `/${qid}`, "Rascunho salvo. Ele só vale para os clientes depois de publicar.");

  const problem = publishError({ title: content.title, questions: content.questions, acceptanceRequired: content.acceptance_required, acceptanceText: content.acceptance_text ?? "" });
  if (problem) done(slug, `/${qid}`, `Rascunho salvo, mas não dá para publicar ainda: ${problem}`);
  // Nada mudou desde a versão atual? Então não cria uma versão idêntica.
  const { data: cur } = await supabase.from("questionnaires").select("current_version_id").eq("id", qid).eq("client_id", client.id).maybeSingle();
  const { data: curV } = cur?.current_version_id ? await supabase.from("questionnaire_versions").select("version, title, intro, thank_you_text, questions, acceptance_required, acceptance_text").eq("id", cur.current_version_id).maybeSingle() : { data: null };
  if (curV && sameContent({ ...content, title: content.title }, curV as never)) {
    await supabase.from("questionnaire_versions").delete().eq("id", draftId).eq("status", "rascunho");
    done(slug, `/${qid}`, `Nada mudou desde a versão ${curV.version}: altere algo para publicar uma nova versão.`);
  }
  const { data: n, error: pError } = await supabase.rpc("publish_questionnaire_draft", { q: qid });
  if (pError) done(slug, `/${qid}`, pError.code === "P0001" ? pError.message : "Não foi possível publicar.");
  done(slug, `/${qid}`, `Versão ${n} publicada. As respostas já dadas continuam ligadas às versões anteriores.`);
}

export async function discardDraft(form: FormData) {
  const slug = str(form, "slug", 80), qid = str(form, "id", 40);
  const { supabase, client, allowed } = await context(slug);
  if (!allowed) done(slug, "", DENIED);
  await supabase.from("questionnaire_versions").delete().eq("questionnaire_id", qid).eq("client_id", client.id).eq("status", "rascunho");
  done(slug, `/${qid}`, "Rascunho descartado. Vale a última versão publicada.");
}

export async function setQuestionnaireStatus(form: FormData) {
  const slug = str(form, "slug", 80), qid = str(form, "id", 40), status = str(form, "status", 12) === "arquivado" ? "arquivado" : "ativo";
  const { supabase, client, allowed } = await context(slug);
  if (!allowed) done(slug, "", DENIED);
  await supabase.from("questionnaires").update({ status, updated_at: new Date().toISOString() }).eq("id", qid).eq("client_id", client.id);
  done(slug, `/${qid}`, status === "ativo" ? "Questionário ativo: os links já enviados voltam a receber respostas e é possível enviar de novo." : "Questionário arquivado: os links já enviados deixam de receber respostas e não dá para enviar novos. O histórico continua guardado.");
}

// Questionário obrigatório: cria a pendência no cadastro dos contatos que ainda não responderam. A cobrança automática fica para as Máquinas.
export async function generatePendencies(form: FormData) {
  const slug = str(form, "slug", 80), qid = str(form, "id", 40);
  const { supabase, allowed, who } = await context(slug);
  if (!allowed) done(slug, "", DENIED);
  const { data, error } = await supabase.rpc("create_required_pendencies", { q: qid, by_name: who });
  if (error) done(slug, `/${qid}`, error.code === "P0001" ? error.message : "Não foi possível gerar as pendências.");
  done(slug, `/${qid}`, data === 0 ? "Nenhuma pendência nova: todos os contatos já responderam ou já têm pendência." : `${data} ${data === 1 ? "pendência criada" : "pendências criadas"}.`);
}

// Envio de um questionário a um contato EXISTENTE. Os dois caminhos (a partir da ficha do contato e a partir do questionário) chamam esta
// mesma ação: contato + questionário + canal. Só estado e link trafegam aqui, nunca respostas.
export async function sendQuestionnaireAction(slug: string, input: { contactIds: string[]; questionnaireId: string; via: string }): Promise<SendResult> {
  const { supabase, client, allowed, who } = await context(slug);
  if (!allowed) return { ok: false, message: DENIED };
  const admin = createAdminClient();
  const whatsappConversation = async (contactId: string) => {
    const { data } = await admin.from("conversations").select("id, channels:channels!conversations_channel_id_fkey!inner(kind, status)")
      .eq("client_id", client.id).eq("contact_id", contactId).eq("channels.kind", "whatsapp").eq("channels.status", "conectado").order("last_message_at", { ascending: false }).limit(1).maybeSingle();
    return (data?.id as string | undefined) ?? null;
  };
  const result = await sendQuestionnaire({
    db: supabase as unknown as SendDeps["db"], clientId: client.id, clientName: client.name, who,
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "",
    hasWhatsapp: async (contactId) => !!(await whatsappConversation(contactId)),
    // Usa o canal WhatsApp da própria Naya (e o modo teste, se estiver ligado, desvia ou bloqueia o envio).
    sendWhatsapp: async (contactId, text) => {
      const conv = await whatsappConversation(contactId);
      if (!conv) return { ok: false, error: "sem conversa no WhatsApp" };
      const sent = await deliverToChannel(client.id, conv, { text }, { author: "equipe" });
      if (!sent) return { ok: false, error: await whyNotDelivered(client.id, conv) };
      return sent.ok ? { ok: true } : { ok: false, error: sent.error };
    },
    // E-mail pela infraestrutura existente (Resend): remetente da empresa quando configurado e válido; senão, o remetente padrão da Naya
    // (a resposta diz qual dos dois foi usado).
    sendEmail: async (to, name, subject, html, text) => {
      const sender = await emailSender(supabase, client.id, client.slug);
      const r = await sendEmail(to, subject, html, { text, testLabel: name ?? undefined, ...(sender.own ? { from: sender.from, replyTo: sender.replyTo } : {}) });
      return r.ok ? { ok: true, from: { own: sender.own, address: sender.address } } : { ok: false, error: r.error };
    },
  }, input);
  revalidatePath(`/c/${slug}`, "layout");
  return result;
}

export type PickerContact = { id: string; name: string | null; phone: string | null; email: string | null; photoUrl: string | null; hasWhatsapp: boolean; optedOut: boolean };

// Lista para o seletor de contatos: os mais recentes ou os que combinam com a busca digitada dentro do seletor. Traz o que ajuda a
// reconhecer a pessoa (foto, nome, telefone, e-mail) e se o WhatsApp está disponível. Nada de respostas.
export async function listContactsForPicker(slug: string, search: string): Promise<PickerContact[]> {
  const { supabase, client, allowed } = await context(slug);
  if (!allowed) return [];
  const term = search.trim().slice(0, 60).replace(/[%,()]/g, "");
  const digits = term.replace(/\D/g, "");
  let q = supabase.from("contacts").select("id, name, phone, email, photo_path, opted_out_at").eq("client_id", client.id).is("merged_into", null).order("last_message_at", { ascending: false, nullsFirst: false }).limit(50);
  if (term) q = q.or([`name.ilike.%${term}%`, `email.ilike.%${term}%`, ...(digits.length >= 3 ? [`phone.ilike.%${digits}%`] : [])].join(","));
  const { data } = await q;
  const rows = (data ?? []) as { id: string; name: string | null; phone: string | null; email: string | null; photo_path: string | null; opted_out_at: string | null }[];
  if (rows.length === 0) return [];
  const [{ data: ids }, { data: signed }] = await Promise.all([
    supabase.from("contact_identities").select("contact_id").eq("channel_kind", "whatsapp").in("contact_id", rows.map((r) => r.id)),
    rows.some((r) => r.photo_path) ? supabase.storage.from("fotos-contatos").createSignedUrls(rows.map((r) => r.photo_path).filter((x): x is string => !!x), 3600) : Promise.resolve({ data: [] }),
  ]);
  const wa = new Set((ids ?? []).map((i) => i.contact_id as string));
  const photo = new Map((signed ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
  return rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, email: r.email, photoUrl: r.photo_path ? photo.get(r.photo_path) ?? null : null, hasWhatsapp: wa.has(r.id), optedOut: !!r.opted_out_at }));
}
