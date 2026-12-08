"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audienceFromForm, isAudience } from "@/lib/campaign-audience";
import { contactsInsideInviteWindow, INVITE_WINDOW_DAYS } from "@/lib/invite-window";
import { audienceRows } from "@/lib/campaigns";
import { SMART_LISTS } from "@/lib/radar";
import { canDistribute, needsOptions, parseOptions, questionError, surveyNameError, surveyTemplate, thankYouTextError, type QuestionType } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";
import { contactVars, renderTemplate } from "@/lib/templates";
import { plural } from "@/lib/format";

// Ações do módulo Pesquisas (extensão do NPS). Permissão "nps" — a mesma do relatório de NPS (o banco também
// confere via RLS). Nunca lê/repassa client_id do formulário: todo update é sempre .eq("client_id", client.id).

// Convites por transação na audiência (ver sendToAudience).
const INVITE_INSERT_CHUNK = 100;

const str = (form: FormData, key: string, max = 2000) => String(form.get(key) ?? "").trim().slice(0, max);

async function context(form: FormData) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", str(form, "slug", 80)).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "nps" });
  if (allowed !== true) throw new Error("Sem acesso ao NPS");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, who: (me as string | null) ?? "Equipe" };
}
function toList(slug: string, message?: string): never {
  revalidatePath(`/c/${slug}/nps/pesquisas`);
  redirect(`/c/${slug}/nps/pesquisas${message ? `?aviso=${encodeURIComponent(message)}` : ""}`);
}
function toEditor(slug: string, id: string, message?: string): never {
  revalidatePath(`/c/${slug}/nps/pesquisas/${id}/editar`);
  redirect(`/c/${slug}/nps/pesquisas/${id}/editar${message ? `?aviso=${encodeURIComponent(message)}` : ""}`);
}

export async function createSurvey(form: FormData) {
  const { supabase, client, who } = await context(form);
  const name = str(form, "name", 120);
  const error = surveyNameError(name);
  if (error) toList(client.slug, error);
  const mode = str(form, "mode") === "anonima" ? "anonima" : "identificada";
  const { data: survey, error: dbError } = await supabase.from("surveys").insert({ client_id: client.id, name, mode, created_by_name: who }).select("id").single();
  if (dbError || !survey) toList(client.slug, "Não foi possível criar a pesquisa.");
  const template = surveyTemplate(str(form, "template", 40));
  if (template) {
    await supabase.from("survey_questions").insert(template.questions.map((q, i) => ({
      survey_id: survey.id, client_id: client.id, type: q.type, text: q.text, options: q.options ?? null, required: !!q.required, sort: i,
    })));
  }
  toEditor(client.slug, survey.id, "Pesquisa criada.");
}

function toShare(slug: string, id: string, message: string): never {
  revalidatePath(`/c/${slug}/nps/pesquisas/${id}/compartilhar`);
  redirect(`/c/${slug}/nps/pesquisas/${id}/compartilhar?aviso=${encodeURIComponent(message)}`);
}

// Contatos que já têm convite desta pesquisa (usado no envio e na contagem do botão "Enviar para N contatos").
async function alreadyInvited(supabase: Awaited<ReturnType<typeof createClient>>, surveyId: string) {
  const { data } = await supabase.from("survey_invites").select("contact_id").eq("survey_id", surveyId).not("contact_id", "is", null).limit(10000);
  return new Set((data ?? []).map((r) => r.contact_id as string));
}

async function ownedSurvey(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, id: string) {
  const { data } = await supabase.from("surveys").select("id, name, mode, status").eq("id", id).eq("client_id", clientId).maybeSingle();
  return data;
}

// Lê e grava as configurações do formulário do editor. Devolve a mensagem de erro (ou null se gravou) — usada
// tanto pelo "Salvar" quanto pelo "Publicar pesquisa", que submete o MESMO formulário: publicar nunca descarta
// o que foi digitado e ainda não salvo.
async function writeSettings(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, id: string, form: FormData): Promise<string | null> {
  const name = str(form, "name", 120);
  const nameErr = surveyNameError(name);
  if (nameErr) return nameErr;
  const thankYou = str(form, "thank_you_text", 300);
  const thankYouErr = thankYouTextError(thankYou);
  if (thankYouErr) return thankYouErr;
  const description = str(form, "description", 500) || null;
  // Aceita "2026-10-20" (campo de data simples do editor) ou "2026-10-20T18:00" (datetime-local, usado em
  // outros formulários do projeto) — ambos no horário de Brasília. Data simples encerra no fim do dia (23:59).
  const expiresLocal = str(form, "expires_at", 20);
  const expiresAt =
    /^\d{4}-\d{2}-\d{2}$/.test(expiresLocal) ? new Date(`${expiresLocal}T23:59:00-03:00`).toISOString()
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(expiresLocal) ? new Date(`${expiresLocal}:00-03:00`).toISOString()
    : null;
  const maxRaw = Number(str(form, "max_responses", 10));
  const maxResponses = Number.isInteger(maxRaw) && maxRaw > 0 ? maxRaw : null;
  const mode = str(form, "mode") === "anonima" ? "anonima" : "identificada";
  const { error } = await supabase.from("surveys").update({
    name, description, mode, thank_you_text: thankYou, expires_at: expiresAt, max_responses: maxResponses, updated_at: new Date().toISOString(),
  }).eq("id", id).eq("client_id", clientId);
  return error ? "Não foi possível salvar." : null;
}

export async function saveSurveySettings(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id", 40);
  const survey = await ownedSurvey(supabase, client.id, id);
  if (!survey) toList(client.slug, "Pesquisa não encontrada.");
  const error = await writeSettings(supabase, client.id, id, form);
  toEditor(client.slug, id, error ?? "Configurações salvas.");
}

// "Publicar pesquisa" do editor: grava o formulário e só então publica. Sem nenhuma pergunta não publica — a
// página pública não tem o que mostrar.
export async function publishSurvey(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id", 40);
  const survey = await ownedSurvey(supabase, client.id, id);
  if (!survey) toList(client.slug, "Pesquisa não encontrada.");
  const error = await writeSettings(supabase, client.id, id, form);
  if (error) toEditor(client.slug, id, error);
  const { count } = await supabase.from("survey_questions").select("id", { count: "exact", head: true }).eq("survey_id", id).eq("client_id", client.id);
  if (!count) toEditor(client.slug, id, "Adicione pelo menos uma pergunta antes de publicar.");
  const { error: statusError } = await supabase.from("surveys").update({ status: "ativa", updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id);
  if (statusError) toEditor(client.slug, id, "Não foi possível publicar.");
  revalidatePath(`/c/${client.slug}/nps/pesquisas`);
  redirect(`/c/${client.slug}/nps/pesquisas/${id}/compartilhar?aviso=${encodeURIComponent("Pesquisa publicada! Agora é só compartilhar.")}`);
}

// Aplica um modelo pronto a uma pesquisa já criada (o botão "+ Nova pesquisa" da lista cria em branco; o
// modelo vira um atalho dentro do editor, pra quem preferir começar de um ponto de partida).
export async function applyTemplate(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id", 40);
  const survey = await ownedSurvey(supabase, client.id, id);
  if (!survey) toList(client.slug, "Pesquisa não encontrada.");
  const template = surveyTemplate(str(form, "template", 40));
  if (!template) toEditor(client.slug, id, "Modelo não encontrado.");
  const { count } = await supabase.from("survey_questions").select("id", { count: "exact", head: true }).eq("survey_id", id).eq("client_id", client.id);
  const { error } = await supabase.from("survey_questions").insert(template.questions.map((q, i) => ({
    survey_id: id, client_id: client.id, type: q.type, text: q.text, options: q.options ?? null, required: !!q.required, sort: (count ?? 0) + i,
  })));
  toEditor(client.slug, id, error ? "Não foi possível aplicar o modelo." : "Perguntas do modelo adicionadas.");
}

// Também usada para "Publicar pesquisa" (rascunho -> ativa): é a mesma transição de status de sempre, só muda
// a mensagem mostrada. Nunca aceita 'rascunho' como destino — não existe ação de "voltar a ser rascunho".
// "back=editor" vem só dos botões de status dentro do editor (fica lá); da lista, sem isso, volta pra lista.
export async function setSurveyStatus(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id", 40);
  const status = str(form, "status", 20);
  const toEditorPage = str(form, "back", 10) === "editor";
  const go = (message: string): never => (toEditorPage ? toEditor(client.slug, id, message) : toList(client.slug, message));
  if (!["ativa", "encerrada", "arquivada"].includes(status)) go("Status inválido.");
  const survey = await ownedSurvey(supabase, client.id, id);
  if (!survey) toList(client.slug, "Pesquisa não encontrada.");
  const wasDraft = survey.status === "rascunho";
  if (status === "ativa") {
    const { count } = await supabase.from("survey_questions").select("id", { count: "exact", head: true }).eq("survey_id", id).eq("client_id", client.id);
    if (!count) go("Adicione pelo menos uma pergunta antes de publicar.");
  }
  const { error } = await supabase.from("surveys").update({ status, updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id);
  go(error
    ? "Não foi possível atualizar o status."
    : status === "ativa" ? (wasDraft ? "Pesquisa publicada! Já pode ser compartilhada/enviada." : "Pesquisa reaberta.")
    : status === "encerrada" ? "Pesquisa encerrada."
    : "Pesquisa arquivada.");
}

export async function duplicateSurvey(form: FormData) {
  const { supabase, client, who } = await context(form);
  const id = str(form, "id", 40);
  const { data: original } = await supabase.from("surveys").select("name, description, mode, thank_you_text").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!original) toList(client.slug, "Pesquisa não encontrada.");
  const { data: questions } = await supabase.from("survey_questions").select("type, text, description, options, touchpoint_id, required, sort").eq("survey_id", id).eq("client_id", client.id).order("sort");
  const { data: copy, error } = await supabase.from("surveys").insert({
    client_id: client.id, name: `${original.name} (cópia)`, description: original.description, mode: original.mode, thank_you_text: original.thank_you_text, created_by_name: who,
  }).select("id").single();
  if (error || !copy) toList(client.slug, "Não foi possível duplicar.");
  if (questions?.length) await supabase.from("survey_questions").insert(questions.map((q) => ({ ...q, survey_id: copy.id, client_id: client.id })));
  toEditor(client.slug, copy.id, "Pesquisa duplicada.");
}

// Perguntas --------------------------------------------------------------------------------------------

export async function addQuestion(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id", 40);
  const survey = await ownedSurvey(supabase, client.id, id);
  if (!survey) toList(client.slug, "Pesquisa não encontrada.");
  const type = str(form, "type", 30) as QuestionType;
  const text = str(form, "text", 300);
  const options = needsOptions(type) ? parseOptions(str(form, "options", 2000)) : [];
  const error = questionError({ type, text, options });
  if (error) toEditor(client.slug, id, error);
  const touchpointId = str(form, "touchpoint_id", 40) || null;
  const { count } = await supabase.from("survey_questions").select("id", { count: "exact", head: true }).eq("survey_id", id).eq("client_id", client.id);
  const { error: insertError } = await supabase.from("survey_questions").insert({
    survey_id: id, client_id: client.id, type, text, options: needsOptions(type) ? options : null,
    touchpoint_id: touchpointId, required: str(form, "required") === "true", sort: count ?? 0,
  });
  // touchpoint_id de outra empresa é recusado pela chave composta (client_id, touchpoint_id) do banco, não só
  // pelo <select> (que já só lista pontos de contato desta empresa) — por isso o erro é checado, não suposto.
  toEditor(client.slug, id, insertError ? "Não foi possível adicionar a pergunta. Verifique o ponto de contato escolhido." : "Pergunta adicionada.");
}

export async function updateQuestion(form: FormData) {
  const { supabase, client } = await context(form);
  const surveyId = str(form, "id", 40);
  const survey = await ownedSurvey(supabase, client.id, surveyId);
  if (!survey) toList(client.slug, "Pesquisa não encontrada.");
  const questionId = str(form, "question_id", 40);
  const type = str(form, "type", 30) as QuestionType;
  const text = str(form, "text", 300);
  const options = needsOptions(type) ? parseOptions(str(form, "options", 2000)) : [];
  const error = questionError({ type, text, options });
  if (error) toEditor(client.slug, surveyId, error);
  const touchpointId = str(form, "touchpoint_id", 40) || null;
  const { error: updateError } = await supabase.from("survey_questions").update({
    type, text, options: needsOptions(type) ? options : null, touchpoint_id: touchpointId, required: str(form, "required") === "true",
  }).eq("id", questionId).eq("survey_id", surveyId).eq("client_id", client.id);
  toEditor(client.slug, surveyId, updateError ? "Não foi possível salvar. Verifique o ponto de contato escolhido." : "Pergunta salva.");
}

export async function duplicateQuestion(form: FormData) {
  const { supabase, client } = await context(form);
  const surveyId = str(form, "id", 40);
  const questionId = str(form, "question_id", 40);
  const { data: q } = await supabase.from("survey_questions").select("type, text, description, options, touchpoint_id, required")
    .eq("id", questionId).eq("survey_id", surveyId).eq("client_id", client.id).maybeSingle();
  if (!q) toEditor(client.slug, surveyId, "Pergunta não encontrada.");
  const { count } = await supabase.from("survey_questions").select("id", { count: "exact", head: true }).eq("survey_id", surveyId).eq("client_id", client.id);
  const { error } = await supabase.from("survey_questions").insert({ ...q, survey_id: surveyId, client_id: client.id, sort: count ?? 0 });
  toEditor(client.slug, surveyId, error ? "Não foi possível duplicar a pergunta." : "Pergunta duplicada.");
}

export async function removeQuestion(form: FormData) {
  const { supabase, client } = await context(form);
  const surveyId = str(form, "id", 40);
  const questionId = str(form, "question_id", 40);
  const { error } = await supabase.from("survey_questions").delete().eq("id", questionId).eq("survey_id", surveyId).eq("client_id", client.id);
  toEditor(client.slug, surveyId, error ? "Não foi possível remover a pergunta." : "Pergunta removida.");
}

export async function reorderQuestions(slug: string, surveyId: string, ids: string[]) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return;
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "nps" });
  if (!allowed) return;
  await Promise.all(ids.map((qid, i) => supabase.from("survey_questions").update({ sort: i }).eq("id", qid).eq("survey_id", surveyId).eq("client_id", client.id)));
  revalidatePath(`/c/${slug}/nps/pesquisas/${surveyId}/editar`);
}

// Envio para audiência: um convite por contato + mensagem na fila da IA, exatamente como o disparo de
// campanhas (crm_tasks, kind "mensagem_ia") — sem fila de envio nova. Funciona pra qualquer modo: o convite
// tem um token próprio (survey_invites), então mesmo numa pesquisa anônima a Naya sabe pra quem mandar —
// só a resposta em si é que não fica amarrada à identidade de quem respondeu (ver /p/[token]).
export async function sendToAudience(form: FormData) {
  const { supabase, client, who } = await context(form);
  const id = str(form, "id", 40);
  const { data: survey } = await supabase.from("surveys").select("id, name, mode, status").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!survey) toList(client.slug, "Pesquisa não encontrada.");
  if (!canDistribute(survey.status)) toShare(client.slug, id, survey.status === "rascunho" ? "Publique a pesquisa antes de enviar para a audiência." : "A pesquisa precisa estar ativa para ser enviada.");
  const audience = audienceFromForm(form, SMART_LISTS.map((l) => l.key));
  if (!isAudience(audience)) toShare(client.slug, id, "Escolha para quem enviar.");
  const { rows: everyone } = await audienceRows(client.id, audience, 2000);
  // Quem já recebeu convite desta pesquisa fica de fora (reenviar pra mesma audiência não duplica mensagem).
  const invited = await alreadyInvited(supabase, id);
  const fresh = everyone.filter((r) => !invited.has(r.id));
  // Janela de 30 dias: quem recebeu QUALQUER convite de pesquisa recentemente é ignorado; os demais seguem.
  const inWindow = await contactsInsideInviteWindow(supabase, client.id, fresh.map((r) => r.id)).catch(() => null);
  if (!inWindow) toShare(client.slug, id, "Não foi possível conferir o intervalo entre pesquisas. Tente de novo.");
  // Ordem fixa por contato: dois lotes simultâneos pegam as travas do banco na mesma ordem (sem impasse).
  const rows = fresh.filter((r) => !inWindow.has(r.id)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!rows.length) toShare(client.slug, id, fresh.length ? `Nenhum convite enviado: ${fresh.length} ${plural(fresh.length, "contato", "contatos")} ainda dentro do intervalo de ${INVITE_WINDOW_DAYS} dias.` : everyone.length ? "Todos desse público já receberam esta pesquisa." : "Ninguém nesse público agora.");
  // Blocos de INVITE_INSERT_CHUNK convites por transação: o gatilho do banco segura uma trava por contato até o fim
  // da transação, então um lote de 2.000 numa só chamada ocuparia 2.000 travas. Cada bloco confirma os seus convites
  // ANTES do próximo; nenhuma mensagem é enfileirada antes de todos os blocos (e só para convites realmente criados).
  const invites: { id: string; contact_id: string; token: string }[] = [];
  let inviteError = false;
  for (let i = 0; i < rows.length; i += INVITE_INSERT_CHUNK) {
    const { data, error: chunkError } = await supabase.from("survey_invites").insert(
      rows.slice(i, i + INVITE_INSERT_CHUNK).map((r) => ({ survey_id: id, client_id: client.id, contact_id: r.id, channel: r.channel, created_by_name: who })),
    ).select("id, contact_id, token");
    if (chunkError || !data) { inviteError = true; break; }
    invites.push(...(data as typeof invites));
  }
  // Falha no meio: os convites de blocos anteriores já foram confirmados, então seguem para a fila (nenhum fica sem mensagem).
  if (inviteError && !invites.length) toShare(client.slug, id, "Não foi possível preparar os convites.");
  // O banco descarta, sem erro, o convite de quem entrou na janela entre a checagem e o insert (outra operação ao mesmo tempo).
  const skipped = fresh.length - invites.length; // inclui, num erro parcial, os blocos não processados
  if (!invites.length) toShare(client.slug, id, `Nenhum convite enviado: ${skipped} ${plural(skipped, "contato", "contatos")} ainda dentro do intervalo de ${INVITE_WINDOW_DAYS} dias.`);
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const vars = await contactVars(client.id, invites.map((r) => r.contact_id as string));
  const { error } = await supabase.from("crm_tasks").insert(invites.map((inv) => ({
    client_id: client.id, contact_id: inv.contact_id, kind: "mensagem_ia", reason: `Pesquisa: ${survey.name}`,
    message: renderTemplate("Oi {primeiro_nome}! Queremos muito ouvir sua opinião, pode responder aqui: {link}", { ...(vars.get(inv.contact_id) ?? {}), link: `${site}/p/${inv.token}` }),
    created_by_name: who,
  })));
  toShare(client.slug, id, error ? "Convites criados, mas não foi possível colocar na fila de envio." : `${invites.length} ${plural(invites.length, "convite", "convites")} na fila de envio.${inviteError ? " Parte do público não foi processada por um erro; envie de novo para completar." : skipped ? ` ${skipped} ${plural(skipped, "ignorado", "ignorados")}: ainda dentro do intervalo de ${INVITE_WINDOW_DAYS} dias.` : ""}`);
}
