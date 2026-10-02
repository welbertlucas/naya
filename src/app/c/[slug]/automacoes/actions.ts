"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { automationTextError, automationToggleError, ensureNpsLink } from "@/lib/automacoes-rules";
import { canDistribute } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";

// Ações da tela de Automações. Permissão "automacoes" (o banco também confere via RLS).
//
// Nunca lê nem repassa kind/managed/client_id do formulário: o update sempre é montado explicitamente só com
// "active" ou "steps" — não tem spread de FormData em nenhuma action do painel, não seria diferente aqui. A
// proteção de banco (constraint + trigger da auditoria de segurança) é a última camada, não a única: falta_deteccao
// é recusada aqui mesmo, antes de qualquer tentativa de escrita (regras em automacoes-rules.ts, testadas à parte).

const str = (form: FormData, key: string, max = 2000) => String(form.get(key) ?? "").trim().slice(0, max);

// Para onde voltar depois da ação: o quadro ou a página da automação (campo "back" = "/<id>").
const backOf = (form: FormData) => {
  const b = str(form, "back", 60);
  return /^\/[0-9a-f-]{36}$/.test(b) ? b : "";
};
async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug", 80);
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "automacoes" });
  if (!allowed) done(slug, "O seu perfil não tem acesso às automações.");
  return { supabase, client, back: backOf(form) };
}
function done(slug: string, message: string, back = ""): never {
  revalidatePath(`/c/${slug}/automacoes`, "layout");
  redirect(`/c/${slug}/automacoes${back}?aviso=${encodeURIComponent(message)}`);
}

export async function toggleAutomation(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const active = str(form, "active") === "true";
  const { data: automation } = await supabase.from("automations").select("kind").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation) done(client.slug, "Automação não encontrada.", back);
  const toggleError = automationToggleError(automation.kind);
  if (toggleError) done(client.slug, toggleError, back);
  const { error } = await supabase.from("automations").update({ active }).eq("id", id).eq("client_id", client.id);
  done(client.slug, error ? "Não foi possível atualizar a automação." : active ? "Automação ativada." : "Automação desativada.", back);
}

export async function saveAutomationText(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const typed = str(form, "text", 2000);
  const { data: automation } = await supabase.from("automations").select("kind, steps").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation) done(client.slug, "Automação não encontrada.", back);
  const textError = automationTextError(automation.kind, typed);
  if (textError) done(client.slug, textError, back);
  const { text, added } = ensureNpsLink(automation.kind, typed);
  const prevStep = (automation.steps as Record<string, unknown>[] | null)?.[0] ?? {};
  const { error } = await supabase.from("automations").update({ steps: [{ ...prevStep, text }] }).eq("id", id).eq("client_id", client.id);
  done(client.slug, error ? "Não foi possível salvar a mensagem." : added ? "Mensagem salva. Acrescentei o link da pesquisa no final, porque sem ele o cliente não consegue responder." : "Mensagem salva.", back);
}

// Qual pesquisa a automação de NPS envia: vazio = NPS Padrão (o NPS tradicional); senão, uma pesquisa personalizada
// ATIVA da mesma empresa. Cada cliente continua recebendo um link individual (convite próprio).
export async function saveAutomationSurvey(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const surveyId = str(form, "survey_id", 40);
  const { data: automation } = await supabase.from("automations").select("kind").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation) done(client.slug, "Automação não encontrada.", back);
  if (automation.kind !== "nps") done(client.slug, "Só a pesquisa de satisfação escolhe qual pesquisa enviar.", back);
  if (!surveyId) {
    const { error } = await supabase.from("automations").update({ survey_id: null }).eq("id", id).eq("client_id", client.id);
    done(client.slug, error ? "Não foi possível salvar." : "Pronto: a automação envia o NPS Padrão.", back);
  }
  const { data: survey } = await supabase.from("surveys").select("id, name, status").eq("id", surveyId).eq("client_id", client.id).maybeSingle();
  if (!survey) done(client.slug, "Pesquisa não encontrada.", back);
  if (!canDistribute(survey.status)) done(client.slug, "Escolha uma pesquisa ativa: publique-a em Satisfação → Pesquisas.", back);
  const { error } = await supabase.from("automations").update({ survey_id: survey.id }).eq("id", id).eq("client_id", client.id);
  done(client.slug, error ? "Não foi possível salvar." : `Pronto: a automação envia a pesquisa “${survey.name}”. Cada cliente recebe o próprio link.`, back);
}
