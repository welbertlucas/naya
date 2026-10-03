"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { acceptanceHash, acceptsAnswers, assignmentState, floodedQuestionnaire, normalizeQuestions, validateAnswer } from "@/lib/questionnaire-rules";
import { createAdminClient } from "@/lib/supabase/admin";

// Recebe a resposta do questionário pelo LINK INDIVIDUAL de um contato (sem login; grava com o acesso do servidor). Regras:
//  * o link pertence a uma atribuição (contato + questionário + versão): a resposta só pode ser desse contato e dessa versão;
//  * uso único: a atribuição é "reivindicada" antes de gravar, então duas abas ou duas pessoas não respondem duas vezes;
//  * NUNCA cria nem altera contato: a identidade é a do cadastro;
//  * o aceite é gravado À PARTE (texto exato, hash, data/hora, IP, dispositivo);
//  * respostas e aceite são imutáveis (banco); nada aqui entra em log, no Cérebro ou em contexto de IA.
export async function submitQuestionnaire(form: FormData) {
  const token = String(form.get("token") ?? "");
  if (!/^[0-9a-f]{64}$/.test(token)) redirect("/");
  const back = (code: string): never => redirect(`/q/${token}?erro=${code}`);
  if (String(form.get("website") ?? "") !== "") redirect(`/q/${token}?enviado=1`); // robô: finge que deu certo e não grava nada

  const admin = createAdminClient();
  const { data: assignment } = await admin.from("questionnaire_assignments").select("id, status, expires_at, questionnaire_id, version_id, contact_id").eq("token", token).maybeSingle();
  if (!assignment) redirect("/");
  if (assignmentState({ status: assignment.status, expiresAt: assignment.expires_at }, new Date()) !== "aberta") redirect(`/q/${token}`);
  const { data: q } = await admin.from("questionnaires").select("id, client_id, status, current_version_id").eq("id", assignment.questionnaire_id).maybeSingle();
  // (o gate usa o questionário ativo com versão publicada; a versão mostrada é a da atribuição)
  if (!q || !acceptsAnswers({ status: q.status, currentVersionId: q.current_version_id })) redirect(`/q/${token}`);

  // A versão é a da atribuição; o que veio do formulário só confirma que a pessoa viu essa mesma (outra coisa = formulário velho/adulterado).
  if (String(form.get("version_id") ?? "") !== assignment.version_id) back("falha");
  const { data: v } = await admin.from("questionnaire_versions").select("id, questions, acceptance_required, acceptance_text").eq("id", assignment.version_id).eq("questionnaire_id", q.id).eq("status", "publicada").maybeSingle();
  if (!v) back("falha");

  const since = new Date(Date.now() - 10 * 60000).toISOString();
  const { count: recent } = await admin.from("questionnaire_responses").select("id", { count: "exact", head: true }).eq("questionnaire_id", q.id).gte("created_at", since);
  if (floodedQuestionnaire(recent ?? 0)) back("limite");

  const answers: { question_key: string; value: unknown }[] = [];
  for (const qq of normalizeQuestions(v!.questions)) {
    const raw = qq.type === "multipla_escolha" ? form.getAll(`q_${qq.key}`).map(String) : (form.get(`q_${qq.key}`) as string | null);
    const result = validateAnswer(qq, raw);
    if (!result.ok) back("dados");
    if (result.ok && result.value) answers.push({ question_key: qq.key, value: result.value });
  }
  if (v!.acceptance_required && form.get("aceite") !== "on") back("aceite");

  // Reivindica o envio (uso único) antes de gravar.
  const { data: claimed } = await admin.from("questionnaire_assignments").update({ status: "respondido", answered_at: new Date().toISOString() }).eq("id", assignment.id).in("status", ["pendente", "enviado"]).select("id").maybeSingle();
  if (!claimed) redirect(`/q/${token}`);

  const { data: response, error } = await admin.from("questionnaire_responses").insert({
    client_id: q.client_id, questionnaire_id: q.id, version_id: v!.id, assignment_id: assignment.id, contact_id: assignment.contact_id,
  }).select("id").single();
  const undo = async () => {
    if (response) await admin.from("questionnaire_responses").delete().eq("id", response.id); // apaga resposta, valores e aceite incompletos
    await admin.from("questionnaire_assignments").update({ status: "enviado", answered_at: null, response_id: null }).eq("id", assignment.id);
  };
  if (error || !response) { await undo(); back("falha"); }

  let failed = false;
  if (answers.length) failed = !!(await admin.from("questionnaire_answers").insert(answers.map((a) => ({ ...a, response_id: response!.id, client_id: q.client_id })))).error;
  if (!failed && v!.acceptance_required) {
    const h = await headers();
    const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim().slice(0, 64) || h.get("x-real-ip")?.slice(0, 64) || null;
    const text = v!.acceptance_text ?? "";
    failed = !!(await admin.from("questionnaire_acceptances").insert({
      client_id: q.client_id, response_id: response!.id, contact_id: assignment.contact_id, questionnaire_id: q.id, version_id: v!.id,
      acceptance_text: text, acceptance_text_sha256: acceptanceHash(text), ip, user_agent: (h.get("user-agent") ?? "").slice(0, 400) || null,
    })).error;
  }
  if (failed) { await undo(); back("falha"); }
  await admin.from("questionnaire_assignments").update({ response_id: response!.id }).eq("id", assignment.id);
  redirect(`/q/${token}?enviado=1`);
}
