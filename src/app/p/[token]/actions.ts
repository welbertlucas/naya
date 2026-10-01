"use server";

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { acceptsResponses, dedupeKey, validateAnswer, type QuestionType } from "@/lib/survey-rules";
import { createAdminClient } from "@/lib/supabase/admin";

// Grava a resposta da pesquisa pública (sem login). Preview nunca grava nada. Identificada: uma resposta por
// convite (claim atômico, mesmo padrão de nps_invites/automation_runs). Anônima: bloqueio por dedupe_key
// (cookie de curta duração), não por IP — várias pessoas podem responder do mesmo Wi-Fi da academia.
const COOKIE = "naya_pesquisa";

async function dedupeToken() {
  const jar = await cookies();
  let token = jar.get(COOKIE)?.value;
  if (!token || !/^[a-f0-9-]{36}$/.test(token)) {
    token = randomUUID();
    jar.set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60 * 24, path: "/p" });
  }
  return token;
}

export async function submitSurveyResponse(form: FormData) {
  const token = String(form.get("token") ?? "");
  if (!/^[0-9a-f]{64}$/.test(token)) redirect("/");
  const isPreview = String(form.get("preview") ?? "") === "1";
  if (isPreview) redirect(`/p/${token}?preview=1&enviado=1`);

  const admin = createAdminClient();
  const { data: invite } = await admin.from("survey_invites").select("id, survey_id, answered_at, contact_id, client_id").eq("token", token).maybeSingle();
  let surveyId: string;
  if (invite) {
    if (invite.answered_at) redirect(`/p/${token}?enviado=1`);
    surveyId = invite.survey_id;
  } else {
    const { data: survey } = await admin.from("surveys").select("id, mode").eq("token", token).maybeSingle();
    if (!survey || survey.mode !== "anonima") redirect("/");
    surveyId = survey.id;
  }

  const [{ data: survey }, { data: questions }, { count: responseCount }] = await Promise.all([
    admin.from("surveys").select("client_id, status, expires_at, max_responses").eq("id", surveyId).maybeSingle(),
    admin.from("survey_questions").select("id, type, text, options, required").eq("survey_id", surveyId).order("sort"),
    admin.from("survey_responses").select("id", { count: "exact", head: true }).eq("survey_id", surveyId),
  ]);
  if (!survey) redirect("/");
  const accept = acceptsResponses(survey, responseCount ?? 0);
  if (!accept.ok) redirect(`/p/${token}`);

  const answers: { question_id: string; client_id: string; value: unknown }[] = [];
  for (const q of questions ?? []) {
    const type = q.type as QuestionType;
    const raw = type === "multipla_escolha" ? form.getAll(`q_${q.id}`).map(String) : (form.get(`q_${q.id}`) as string | null);
    const result = validateAnswer({ type, required: q.required, options: q.options as string[] | null }, raw);
    if (!result.ok) redirect(`/p/${token}`); // required não preenchida ou valor inválido: volta pro formulário (defesa além do HTML required)
    if (result.value) answers.push({ question_id: q.id, client_id: survey.client_id, value: result.value });
  }

  if (invite) {
    const { data: claimed } = await admin.from("survey_invites").update({ answered_at: new Date().toISOString() }).eq("id", invite.id).is("answered_at", null).select("id");
    if (!claimed?.length) redirect(`/p/${token}?enviado=1`); // alguém respondeu ao mesmo tempo
    // Conversa mais recente do contato (mesma busca do worker da fila mensagem_ia): guardada aqui pra
    // "Responder a Pesquisas" poder responder pelo mesmo canal, sem nunca criar uma conversa nova.
    const conversationId = invite.contact_id
      ? (await admin.from("conversations").select("id").eq("client_id", invite.client_id).eq("contact_id", invite.contact_id).order("last_message_at", { ascending: false }).limit(1).maybeSingle()).data?.id ?? null
      : null;
    const { data: response } = await admin.from("survey_responses").insert({ survey_id: surveyId, client_id: survey.client_id, invite_id: invite.id, conversation_id: conversationId }).select("id").single();
    if (response) {
      await admin.from("survey_invites").update({ response_id: response.id }).eq("id", invite.id);
      if (answers.length) await admin.from("survey_answers").insert(answers.map((a) => ({ ...a, response_id: response.id })));
    }
  } else {
    const dedupe = dedupeKey(await dedupeToken(), surveyId);
    const { data: response, error } = await admin.from("survey_responses").insert({ survey_id: surveyId, client_id: survey.client_id, dedupe_key: dedupe }).select("id").single();
    if (error || !response) redirect(`/p/${token}?enviado=1`); // unique_violation (23505): mesmo cookie já respondeu esta pesquisa
    if (answers.length) await admin.from("survey_answers").insert(answers.map((a) => ({ ...a, response_id: response.id })));
  }
  redirect(`/p/${token}?enviado=1`);
}
