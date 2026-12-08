"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { saveConfirmacaoMessage } from "@/lib/confirmacao-config";
import { AUSENCIA, validAusenciaDays } from "@/lib/evo/ausencia";
import { saveEmailRequestMessage } from "@/lib/email-request-config";
import { emailRequestFlags, isEmailRequestMode, type LeadEmailRow, modeOnToggle } from "@/lib/email-request-mode";
import { EMAIL_REQUEST_MAX_CHARS } from "@/lib/lead-rules";
import { CONFIRMACAO_MAX_CHARS } from "@/lib/confirmacao-chat-rules";
import { automationTextError, automationToggleError, ensureNpsLink } from "@/lib/automacoes-rules";
import { emailServiceProblem, getSender, senderPolicy, senderProblem } from "@/lib/email-marketing";
import { FOLLOW_UP_KIND, validateFollowUp } from "@/lib/follow-up-rules";
import { AGENDA_OFF_MESSAGE, channelReady, isAgendaTrigger, isChatChannel, machineNeedsAgenda, unknownVariables, validateMachine, type MachineTrigger } from "@/lib/maquinas-rules";
import { isModuleOff } from "@/lib/module-access-data";
import { CHANNEL_LABEL } from "@/lib/channels";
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
  if (!allowed) done(slug, "O seu perfil não tem acesso às máquinas.");
  return { supabase, client, back: backOf(form) };
}
async function myName(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string) {
  const { data } = await supabase.rpc("my_name", { target: clientId });
  return (data as string | null) ?? "Equipe";
}
// Regras do banco (limite de máquinas ligadas, passos...) já vêm em português: mostra a mensagem delas.
const dbMessage = (error: { code?: string; message: string }, fallback: string) => (error.code === "P0001" ? error.message : fallback);
function done(slug: string, message: string, back = ""): never {
  revalidatePath(`/c/${slug}/maquinas`, "layout");
  redirect(`/c/${slug}/maquinas${back}?aviso=${encodeURIComponent(message)}`);
}

export async function toggleAutomation(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const active = str(form, "active") === "true";
  const { data: automation } = await supabase.from("automations").select("kind, channels, archived_at, trigger_event").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation) done(client.slug, "Máquina não encontrada.", back);
  const toggleError = automationToggleError(automation.kind);
  if (toggleError) done(client.slug, toggleError, back);
  // M6: sem a Agenda, não liga o que depende dela (o banco já cancelaria cada envio; aqui a pessoa fica sabendo). Desligar continua valendo.
  if (active && machineNeedsAgenda(automation) && (await isModuleOff(client.id, "agenda", "action:maquinas"))) done(client.slug, AGENDA_OFF_MESSAGE, back);
  const patch: Record<string, unknown> = { active };
  if (automation.kind === "personalizada") {
    if (active) {
      if (automation.archived_at) done(client.slug, "Restaure a máquina antes de ligar.", back);
      const { data: channels } = await supabase.from("channels").select("kind, status, settings").eq("client_id", client.id);
      const machineChannels = (automation.channels as string[] | null) ?? [];
      const notReady = machineChannels.filter(isChatChannel).filter((k) => !channelReady(channels ?? [], k));
      if (notReady.length) done(client.slug, `Conecte o canal ${notReady.map((k) => CHANNEL_LABEL[k] ?? k).join(" e ")} em Configurações › Canais, ou retire-o da máquina, antes de ligar.`, back);
      // E-mail num passo: só liga com o serviço de e-mail ligado e o remetente da empresa configurado.
      if (machineChannels.includes("email")) {
        const problem = emailServiceProblem() ?? senderProblem(await getSender(supabase, client.id), senderPolicy(), client.slug);
        if (problem) done(client.slug, problem, back);
      }
    }
    patch.updated_by_name = await myName(supabase, client.id);
  }
  const { error } = await supabase.from("automations").update(patch).eq("id", id).eq("client_id", client.id);
  const okMessage = automation.kind === "cobranca_evo"
    ? (active ? "Máquina ligada. Dívidas recusadas no EVO que vencem a partir de hoje entram na lista de Cobranças na próxima leitura." : "Máquina desligada. Ninguém novo entra na lista de Cobranças; quem pagar continua saindo.")
    : automation.kind === "ativos_sem_passagem"
      ? (active ? "Máquina ligada. A partir de hoje, o aluno ativo que completar os dias sem passar na catraca recebe uma mensagem (quem já estava ausente antes não recebe)." : "Máquina desligada. Nenhuma mensagem nova sai; as que já estavam na fila são puladas.")
      : active ? "Máquina ligada." : "Máquina desligada.";
  done(client.slug, error ? dbMessage(error, "Não foi possível atualizar a máquina.") : okMessage, back);
}

export async function saveAutomationText(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const typed = str(form, "text", 2000);
  const { data: automation } = await supabase.from("automations").select("kind, steps").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation) done(client.slug, "Máquina não encontrada.", back);
  const textError = automationTextError(automation.kind, typed);
  if (textError) done(client.slug, textError, back);
  const { text, added } = ensureNpsLink(automation.kind, typed);
  const prevStep = (automation.steps as Record<string, unknown>[] | null)?.[0] ?? {};
  const { error } = await supabase.from("automations").update({ steps: [{ ...prevStep, text }] }).eq("id", id).eq("client_id", client.id);
  done(client.slug, error ? "Não foi possível salvar a mensagem." : added ? "Mensagem salva. Acrescentei o link da pesquisa no final, porque sem ele o cliente não consegue responder." : "Mensagem salva.", back);
}

// Mensagem da confirmação de agendamento (M3): só a máquina "Confirmação 24h antes" a edita, com a regra própria dela (opções, variáveis, tamanho) e "restaurar o padrão".
export async function saveConfirmacaoText(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const { data: automation } = await supabase.from("automations").select("kind").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation) done(client.slug, "Máquina não encontrada.", back);
  if (automation.kind !== "confirmacao") done(client.slug, "Só a máquina de confirmação tem esta mensagem.", back);
  const r = await saveConfirmacaoMessage(supabase, client.id, { text: str(form, "text", CONFIRMACAO_MAX_CHARS + 200), restore: form.get("restore") === "1" });
  done(client.slug, r.message, back);
}

// Cadastro do e-mail do contato (cartão "Primeiro atendimento", antes "Pedido de e-mail"): não é uma linha de automations, é a configuração do cadastro do cliente (client_settings). Quem tem acesso às Máquinas vê e abre o cartão,
// mas gravar exige a permissão de Configurações (a regra do banco): o .select() faz a tela dizer a verdade quando o banco não deixa gravar (0 linhas, sem erro).
async function writeEmailRequest(form: FormData, resolve: (current: LeadEmailRow) => ReturnType<typeof emailRequestFlags> | null, back: string, okMessage: (on: boolean) => string) {
  const { supabase, client } = await context(form);
  const { data: current } = await supabase.from("client_settings").select("lead_email_enabled, lead_email_required").eq("client_id", client.id).maybeSingle();
  const flags = resolve(current);
  if (!flags) done(client.slug, "Escolha quando pedir o e-mail.", back);
  const { data: saved, error } = await supabase.from("client_settings").update(flags).eq("client_id", client.id).select("client_id");
  if (error) done(client.slug, "Não foi possível salvar (o banco ainda precisa ser atualizado).", back);
  if (!saved?.length) done(client.slug, "Não foi possível salvar: o seu perfil não tem permissão para alterar estas configurações.", back);
  done(client.slug, okMessage(flags.lead_email_enabled), back);
}

export async function toggleEmailRequest(form: FormData) {
  const on = str(form, "active") === "true";
  await writeEmailRequest(form, (current) => emailRequestFlags(modeOnToggle(on, current)), "", (enabled) => (enabled ? "Cadastro do e-mail ligado." : "Cadastro do e-mail desligado."));
}

export async function saveEmailRequestMode(form: FormData) {
  const mode = str(form, "mode", 10);
  await writeEmailRequest(form, () => (isEmailRequestMode(mode) ? emailRequestFlags(mode) : null), "/pedido-email", () => "Cadastro do e-mail salvo.");
}

// Texto da mensagem que pede o e-mail (o mesmo que antes ficava em Configurações › Conversas), com a mesma validação e o "restaurar o padrão".
export async function saveEmailRequestText(form: FormData) {
  const { supabase, client } = await context(form);
  const r = await saveEmailRequestMessage(supabase, client.id, { text: str(form, "text", EMAIL_REQUEST_MAX_CHARS + 200), restore: form.get("restore") === "1" });
  done(client.slug, r.message, "/pedido-email");
}

// Ativos sem passagem (EVO): quantos dias sem passar na catraca disparam a mensagem (de 3 a 90). Só o número muda; o texto tem a própria ação.
export async function saveAusenciaDias(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const days = Number(str(form, "days", 4));
  if (!validAusenciaDays(days)) done(client.slug, `Escolha de ${AUSENCIA.minDays} a ${AUSENCIA.maxDays} dias.`, back);
  const { data: automation } = await supabase.from("automations").select("kind, steps").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation) done(client.slug, "Máquina não encontrada.", back);
  if (automation.kind !== "ativos_sem_passagem") done(client.slug, "Só a máquina Ativos sem passagem tem esta configuração.", back);
  const prevStep = (automation.steps as Record<string, unknown>[] | null)?.[0] ?? {};
  const { data: saved, error } = await supabase.from("automations").update({ steps: [{ ...prevStep, days }] }).eq("id", id).eq("client_id", client.id).select("id");
  done(client.slug, error ? dbMessage(error, "Não foi possível salvar.") : !saved?.length ? "Não foi possível salvar: o seu perfil não tem permissão para alterar as máquinas." : `Pronto: a mensagem sai para quem ficar ${days} dias sem passar na catraca.`, back);
}

// Qual pesquisa a automação de NPS envia: vazio = NPS Padrão (o NPS tradicional); senão, uma pesquisa personalizada
// ATIVA da mesma empresa. Cada cliente continua recebendo um link individual (convite próprio).
export async function saveAutomationSurvey(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const surveyId = str(form, "survey_id", 40);
  const { data: automation } = await supabase.from("automations").select("kind").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation) done(client.slug, "Máquina não encontrada.", back);
  if (automation.kind !== "nps") done(client.slug, "Só a máquina de pesquisa de satisfação escolhe qual pesquisa enviar.", back);
  if (!surveyId) {
    const { error } = await supabase.from("automations").update({ survey_id: null }).eq("id", id).eq("client_id", client.id);
    done(client.slug, error ? "Não foi possível salvar." : "Pronto: a máquina envia o NPS Padrão.", back);
  }
  const { data: survey } = await supabase.from("surveys").select("id, name, status").eq("id", surveyId).eq("client_id", client.id).maybeSingle();
  if (!survey) done(client.slug, "Pesquisa não encontrada.", back);
  if (!canDistribute(survey.status)) done(client.slug, "Escolha uma pesquisa ativa: publique-a em Satisfação › Pesquisas.", back);
  const { error } = await supabase.from("automations").update({ survey_id: survey.id }).eq("id", id).eq("client_id", client.id);
  done(client.slug, error ? "Não foi possível salvar." : `Pronto: a máquina envia a pesquisa “${survey.name}”. Cada cliente recebe o próprio link.`, back);
}

// ---- Máquinas criadas pelo usuário (kind = 'personalizada') ----------------------------------------------------
// Nunca repassa kind/managed/active do formulário: a máquina nasce sempre personalizada, desligada e não arquivada
// (o banco confere de novo). Canais e passos passam por validateMachine (maquinas-rules.ts, testada à parte).

function readMachine(form: FormData) {
  const steps = [1, 2, 3].map((i) => ({
    text: String(form.get(`text_${i}`) ?? ""), delay: Number(String(form.get(`delay_${i}`) || "0")), unit: str(form, `unit_${i}`, 10) || "minutos",
    channels: form.getAll(`channels_${i}`).map(String), // cada passo escolhe os seus canais
    email_template_id: str(form, `email_template_${i}`, 40),
  }));
  return validateMachine({
    name: str(form, "name", 200), description: str(form, "description", 1000), layer: str(form, "layer", 30), trigger: str(form, "trigger", 40),
    steps,
    stop_when: form.getAll("stop_when").map(String),
    cooldown_days: str(form, "cooldown_days", 6) === "" ? null : Number(str(form, "cooldown_days", 6)),
  });
}

// Templates dos passos de e-mail: precisam existir na empresa, estar ativos e só usar variáveis que o gatilho oferece
// (o template é compartilhado com o E-mail Marketing, que tem outras variáveis; a conferência é por uso).
async function emailStepsProblem(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, steps: { email_template_id?: string }[], trigger: MachineTrigger): Promise<string | null> {
  const ids = [...new Set(steps.map((st) => st.email_template_id).filter((x): x is string => !!x))];
  if (!ids.length) return null;
  const { data } = await supabase.from("email_templates").select("id, name, subject, body, button_label, active, archived_at").eq("client_id", clientId).in("id", ids);
  const byId = new Map((data ?? []).map((t) => [t.id as string, t]));
  for (const id of ids) {
    const t = byId.get(id);
    if (!t) return "Template de e-mail não encontrado.";
    if (!t.active || t.archived_at) return `O template “${t.name}” está desativado. Escolha outro ou reative-o em Marketing Digital › E-mail Marketing.`;
    const unknown = unknownVariables(`${t.subject}\n${t.body}\n${t.button_label ?? ""}`, trigger);
    if (unknown.length) return `O template “${t.name}” usa ${unknown.map((k) => `{${k}}`).join(", ")}, que não existe para este gatilho. Escolha outro template ou ajuste o gatilho.`;
  }
  return null;
}

// Criar e salvar devolvem o erro de validação em vez de redirecionar: o formulário (useActionState) continua na tela com
// tudo o que foi digitado e mostra só o erro. Sucesso e falta de permissão seguem redirecionando.
export type MachineFormState = { error: string } | null;

export async function createMachine(_prev: MachineFormState, form: FormData): Promise<MachineFormState> {
  const { supabase, client } = await context(form);
  const parsed = readMachine(form);
  if (!parsed.ok) return { error: parsed.error };
  const v = parsed.value;
  if (isAgendaTrigger(v.trigger) && (await isModuleOff(client.id, "agenda", "action:maquinas"))) return { error: `${AGENDA_OFF_MESSAGE} Escolha outro “Quando começa”.` };
  const { data: channels } = await supabase.from("channels").select("kind, status, settings").eq("client_id", client.id);
  const notReady = v.channels.filter(isChatChannel).filter((k) => !channelReady(channels ?? [], k));
  if (notReady.length) return { error: `O canal ${notReady.map((k) => CHANNEL_LABEL[k] ?? k).join(" e ")} não está conectado. Conecte em Configurações › Canais ou desmarque.` };
  const emailProblem = await emailStepsProblem(supabase, client.id, v.steps, v.trigger);
  if (emailProblem) return { error: emailProblem };
  const me = await myName(supabase, client.id);
  const { data, error } = await supabase.from("automations").insert({
    client_id: client.id, kind: "personalizada", name: v.name, description: v.description, layer: v.layer, trigger_event: v.trigger,
    channels: v.channels, steps: v.steps, stop_when: v.stop_when, cooldown_days: v.cooldown_days, active: false, managed: false, created_by_name: me, updated_by_name: me,
  }).select("id").single();
  if (error || !data) {
    return { error: error?.code === "23505" ? "Já existe uma máquina com esse nome." : dbMessage(error ?? { message: "" }, "Não foi possível criar a máquina.") };
  }
  done(client.slug, "Máquina criada, desligada. Revise e ligue quando quiser.", `/${data.id}`);
}

export async function saveMachine(_prev: MachineFormState, form: FormData): Promise<MachineFormState> {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const { data: current } = await supabase.from("automations").select("kind, channels, archived_at, trigger_event").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!current || current.kind !== "personalizada") done(client.slug, "Máquina não encontrada.", back);
  if (current.archived_at) done(client.slug, "Restaure a máquina para editar.", back);
  const parsed = readMachine(form);
  if (!parsed.ok) return { error: parsed.error };
  const v = parsed.value;
  // M6: trocar para um gatilho de agendamento sem a Agenda é recusado; manter o gatilho que já era dela continua valendo.
  if (v.trigger !== current.trigger_event && isAgendaTrigger(v.trigger) && (await isModuleOff(client.id, "agenda", "action:maquinas"))) return { error: `${AGENDA_OFF_MESSAGE} Escolha outro “Quando começa”.` };
  // Canal novo precisa estar conectado (os que já estavam marcados ficam como estão).
  const added = v.channels.filter((k) => !((current.channels as string[] | null) ?? []).includes(k));
  const { data: channels } = await supabase.from("channels").select("kind, status, settings").eq("client_id", client.id);
  const notReady = added.filter(isChatChannel).filter((k) => !channelReady(channels ?? [], k));
  if (notReady.length) return { error: `O canal ${notReady.map((k) => CHANNEL_LABEL[k] ?? k).join(" e ")} não está conectado. Conecte em Configurações › Canais ou desmarque.` };
  const emailProblem = await emailStepsProblem(supabase, client.id, v.steps, v.trigger);
  if (emailProblem) return { error: emailProblem };
  const { error } = await supabase.from("automations").update({
    name: v.name, description: v.description, layer: v.layer, trigger_event: v.trigger, channels: v.channels, steps: v.steps, stop_when: v.stop_when, cooldown_days: v.cooldown_days, updated_by_name: await myName(supabase, client.id),
  }).eq("id", id).eq("client_id", client.id).eq("kind", "personalizada");
  if (error) return { error: error.code === "23505" ? "Já existe uma máquina com esse nome." : dbMessage(error, "Não foi possível salvar a máquina.") };
  done(client.slug, "Máquina salva. Atraso, gatilho e canais valem para os próximos eventos; o texto vale também para a fila.", back);
}

// Arquivar: desliga, cancela só o que ainda está na fila (trigger do banco) e preserva todo o histórico.
export async function archiveMachine(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const { data: a } = await supabase.from("automations").select("kind").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!a || a.kind !== "personalizada") done(client.slug, "Máquina não encontrada.", back);
  const { error } = await supabase.from("automations").update({ active: false, archived_at: new Date().toISOString(), archived_by_name: await myName(supabase, client.id) })
    .eq("id", id).eq("client_id", client.id).eq("kind", "personalizada").is("archived_at", null);
  done(client.slug, error ? "Não foi possível arquivar a máquina." : "Máquina arquivada. Os envios que estavam na fila foram cancelados e o histórico foi mantido.", back);
}

// Restaurar: volta desligada (nunca religa sozinha).
export async function restoreMachine(form: FormData) {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const { data: a } = await supabase.from("automations").select("kind").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!a || a.kind !== "personalizada") done(client.slug, "Máquina não encontrada.", back);
  const { error } = await supabase.from("automations").update({ active: false, archived_at: null, archived_by_name: null, updated_by_name: await myName(supabase, client.id) })
    .eq("id", id).eq("client_id", client.id).eq("kind", "personalizada").not("archived_at", "is", null);
  done(client.slug, error ? (error.code === "23505" ? "Já existe uma máquina com esse nome. Renomeie a outra antes de restaurar." : "Não foi possível restaurar a máquina.") : "Máquina restaurada, desligada. Ligue quando quiser.", back);
}

// ---- Follow-up de contatos sem agendamento (máquina de sistema, kind 'lead_sem_agendamento') -----------------------------
// A pessoa edita os dias (adicionar, remover, alterar) e o texto de cada um; as regras estão em follow-up-rules.ts (testadas à
// parte) e o banco confere de novo. Nunca repassa kind/managed/active do formulário: o update leva só steps, stop_when e cooldown.
export type FollowUpFormState = { error: string } | null;

export async function saveFollowUp(_prev: FollowUpFormState, form: FormData): Promise<FollowUpFormState> {
  const { supabase, client, back } = await context(form);
  const id = str(form, "id", 40);
  const { data: automation } = await supabase.from("automations").select("kind, managed").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!automation || automation.kind !== FOLLOW_UP_KIND || !automation.managed) done(client.slug, "Máquina não encontrada.", back);
  const rows = [1, 2, 3, 4, 5, 6].map((i) => ({ days: str(form, `days_${i}`, 6), text: String(form.get(`text_${i}`) ?? "") }));
  const parsed = validateFollowUp({ rows, stop_when: form.getAll("stop_when").map(String), cooldown_days: str(form, "cooldown_days", 6) });
  if (!parsed.ok) return { error: parsed.error };
  const v = parsed.value;
  const { error } = await supabase.from("automations").update({ steps: v.steps, stop_when: v.stop_when, cooldown_days: v.cooldown_days })
    .eq("id", id).eq("client_id", client.id).eq("kind", FOLLOW_UP_KIND).eq("managed", true);
  if (error) return { error: dbMessage(error, "Não foi possível salvar o follow-up.") };
  done(client.slug, "Follow-up salvo. Os dias valem para as próximas conversas encerradas; o texto vale também para o que já está na fila.", back);
}
