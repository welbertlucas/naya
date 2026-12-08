"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { audienceFromForm } from "@/lib/campaign-audience";
import { EMAIL_LIMITS, EMAIL_MACHINE_MODELS, firstRunAt, isSchedule, machineAudience, marketingVarsProblem, scheduleFromForm } from "@/lib/email-marketing-rules";
import { audienceUsesDebt, DEBT_AUDIENCE_MESSAGE } from "@/lib/audience-resolve";
import { SMART_LISTS } from "@/lib/radar";
import { getSender, senderPolicy, senderProblem, startDueExecutions } from "@/lib/email-marketing";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Ações do E-mail Marketing. Permissão "automacoes" (o banco também confere, por RLS). Nunca repassa
// kind/managed/active/next_run_at do formulário: a máquina nasce sempre email_marketing, desligada e sem execução marcada.
const str = (form: FormData, key: string, max = 300) => String(form.get(key) ?? "").trim().slice(0, max);
const BASE = "/maquinas/email-marketing";
const dbMessage = (error: { code?: string; message: string }, fallback: string) => (error.code === "P0001" ? error.message : fallback);

async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug", 80);
  const { data: client } = await supabase.from("clients").select("id, slug, timezone").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "automacoes" });
  if (!allowed) done(slug, "", "O seu perfil não tem acesso às máquinas.");
  const { data: name } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, me: (name as string | null) ?? "Equipe" };
}
function done(slug: string, path: string, message: string): never {
  revalidatePath(`/c/${slug}/maquinas`, "layout");
  // Sem caminho = a lista, que agora é o filtro "E-mail Marketing" da página única de Máquinas.
  if (path === "__quadro") redirect(`/c/${slug}/maquinas?aviso=${encodeURIComponent(message)}`); // ligar/desligar direto no quadro
  redirect(path === "" ? `/c/${slug}/maquinas?filtro=email&aviso=${encodeURIComponent(message)}` : `/c/${slug}${BASE}${path}?aviso=${encodeURIComponent(message)}`);
}

// M2: o público vem do Radar (lista pronta, filtro salvo da própria empresa, etiquetas ou todos). "manter" guarda o que a máquina já tem (máquinas antigas com condições soltas)
// ou, numa máquina nova começada de um modelo, as condições do modelo (lidas aqui pela chave, nunca do formulário). Nunca se cria um público "novo" por formulário.
async function readAudience(form: FormData, supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, current: unknown, back: string, slug: string) {
  if (str(form, "type", 20) === "manter") {
    if (current !== undefined) return machineAudience(current);
    const model = EMAIL_MACHINE_MODELS.find((m) => m.key === str(form, "modelo", 40));
    if (!model) done(slug, back, "Escolha para quem a máquina envia.");
    return machineAudience(model.filters);
  }
  const audience = audienceFromForm(form, SMART_LISTS.map((l) => l.key));
  if (!audience || audience.type === "novo") done(slug, back, "Escolha para quem a máquina envia: uma lista do Radar, um filtro salvo, etiquetas ou todos os contatos.");
  if (audience.type === "filtro") {
    const { data: f } = await supabase.from("crm_filters").select("id").eq("id", audience.filter_id).eq("client_id", clientId).maybeSingle();
    if (!f) done(slug, back, "Filtro não encontrado.");
    if (await audienceUsesDebt(supabase, clientId, audience)) done(slug, back, DEBT_AUDIENCE_MESSAGE); // G4: cobrança só pela tela de Cobranças
  }
  return audience;
}

async function readMachine(form: FormData, supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, timezone: string, back: string, slug: string, current?: unknown, wasOneOff = false) {
  const name = str(form, "name", 200);
  if (!name) done(slug, back, "Dê um nome para a máquina.");
  if (name.length > EMAIL_LIMITS.maxName) done(slug, back, `O nome pode ter até ${EMAIL_LIMITS.maxName} caracteres.`);
  const schedule = scheduleFromForm(form, timezone);
  if (!schedule.ok) done(slug, back, schedule.error);
  // M1: envio único (agora ou numa data) é campanha de e-mail. Só a máquina que já era de envio único pode continuar assim.
  if (schedule.value.mode !== "recorrente" && !wasOneOff) done(slug, back, "Para enviar uma vez só, crie uma campanha de e-mail em Marketing Digital › Campanhas. A máquina de e-mail envia de tempos em tempos.");
  const { data: template } = await supabase.from("email_templates").select("id, name, subject, body, button_label, active, archived_at").eq("id", str(form, "template_id", 40)).eq("client_id", clientId).maybeSingle();
  if (!template) done(slug, back, "Escolha o template do e-mail.");
  if (!template.active || template.archived_at) done(slug, back, "O template escolhido está desativado. Escolha outro ou reative-o em Marketing Digital › E-mail Marketing.");
  // O template é compartilhado com as Máquinas de atendimento; no E-mail Marketing só valem as variáveis de contato.
  const bad = marketingVarsProblem(`${template.subject}\n${template.body}\n${template.button_label ?? ""}`);
  if (bad.length) done(slug, back, `O template “${template.name}” usa ${bad.map((k) => `{${k}}`).join(", ")}, que só existe em máquinas de atendimento. Escolha outro template.`);
  return {
    name, email_template_id: template.id as string, audience: await readAudience(form, supabase, clientId, current, back, slug), schedule: schedule.value,
    min_interval_days: schedule.minInterval ?? EMAIL_LIMITS.defaultMinIntervalDays, channels: ["email"],
  };
}

export async function createEmailMachine(form: FormData) {
  const { supabase, client, me } = await context(form);
  const v = await readMachine(form, supabase, client.id, client.timezone, "/nova", client.slug);
  const { data, error } = await supabase.from("automations").insert({
    client_id: client.id, kind: "email_marketing", ...v, active: false, managed: false, steps: [], created_by_name: me, updated_by_name: me,
  }).select("id").single();
  if (error || !data) done(client.slug, "/nova", error?.code === "23505" ? "Já existe uma máquina de e-mail com esse nome." : dbMessage(error ?? { message: "" }, "Não foi possível criar a máquina."));
  done(client.slug, `/${data.id}`, "Máquina criada, desligada. Confira o público e ligue quando quiser.");
}

export async function saveEmailMachine(form: FormData) {
  const { supabase, client, me } = await context(form);
  const id = str(form, "id", 40);
  const back = `/${id}`;
  const { data: current } = await supabase.from("automations").select("kind, active, archived_at, audience, schedule").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!current || current.kind !== "email_marketing") done(client.slug, "", "Máquina não encontrada.");
  if (current.archived_at) done(client.slug, back, "Restaure a máquina para editar.");
  if (current.active) done(client.slug, back, "Desligue a máquina para editar: assim nada muda no meio de uma rodada.");
  const v = await readMachine(form, supabase, client.id, client.timezone, back, client.slug, current.audience ?? {}, isSchedule(current.schedule) && current.schedule.mode !== "recorrente");
  const { error } = await supabase.from("automations").update({ ...v, updated_by_name: me }).eq("id", id).eq("client_id", client.id).eq("kind", "email_marketing");
  done(client.slug, back, error ? (error.code === "23505" ? "Já existe uma máquina de e-mail com esse nome." : dbMessage(error, "Não foi possível salvar a máquina.")) : "Máquina salva.");
}

// Ligar marca a próxima execução: "agora" = já; "agendado" = na data; "recorrente" = no próximo horário do ciclo.
// O público é resolvido de novo quando a execução começa (não vale o que a tela mostrou).
export async function toggleEmailMachine(form: FormData) {
  const { supabase, client, me } = await context(form);
  const id = str(form, "id", 40);
  const back = str(form, "from", 10) === "quadro" ? "__quadro" : `/${id}`;
  const turnOn = str(form, "active", 5) === "true";
  const { data: m } = await supabase.from("automations").select("kind, active, archived_at, schedule").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!m || m.kind !== "email_marketing") done(client.slug, "", "Máquina não encontrada.");
  if (!turnOn) {
    const { error } = await supabase.from("automations").update({ active: false, next_run_at: null, updated_by_name: me }).eq("id", id).eq("client_id", client.id);
    // O que ainda estava na fila não sai: cancelado com o motivo (o histórico do que já foi enviado fica).
    if (!error) await createAdminClient().from("automation_runs").update({ status: "cancelado", reason: "Máquina desligada." }).eq("automation_id", id).eq("client_id", client.id).eq("status", "agendado");
    done(client.slug, back, error ? "Não foi possível desligar a máquina." : "Máquina desligada. O que estava na fila foi cancelado.");
  }
  if (m.archived_at) done(client.slug, back, "Restaure a máquina antes de ligar.");
  const problem = senderProblem(await getSender(supabase, client.id), senderPolicy(), client.slug);
  if (problem) done(client.slug, back, problem);
  if (!isSchedule(m.schedule)) done(client.slug, back, "A agenda da máquina está incompleta. Edite e salve.");
  const first = firstRunAt(m.schedule, new Date(), client.timezone);
  if (!first) done(client.slug, back, "A data do envio já passou. Edite a máquina e escolha outra data.");
  const { error } = await supabase.from("automations").update({ active: true, next_run_at: first.toISOString(), updated_by_name: me }).eq("id", id).eq("client_id", client.id);
  if (error) done(client.slug, back, dbMessage(error, "Não foi possível ligar a máquina."));
  if (m.schedule.mode === "agora") after(() => startDueExecutions(id));
  done(client.slug, back, m.schedule.mode === "agora" ? "Máquina ligada: a rodada está começando e os e-mails saem aos poucos." : "Máquina ligada. A próxima rodada está marcada.");
}

export async function archiveEmailMachine(form: FormData) {
  const { supabase, client, me } = await context(form);
  const id = str(form, "id", 40);
  const { error } = await supabase.from("automations").update({ active: false, next_run_at: null, archived_at: new Date().toISOString(), archived_by_name: me, updated_by_name: me })
    .eq("id", id).eq("client_id", client.id).eq("kind", "email_marketing").is("archived_at", null);
  done(client.slug, error ? `/${id}` : "", error ? "Não foi possível arquivar a máquina." : "Máquina arquivada. O que estava na fila foi cancelado e o histórico foi mantido.");
}

export async function restoreEmailMachine(form: FormData) {
  const { supabase, client, me } = await context(form);
  const id = str(form, "id", 40);
  const { error } = await supabase.from("automations").update({ active: false, archived_at: null, archived_by_name: null, updated_by_name: me })
    .eq("id", id).eq("client_id", client.id).eq("kind", "email_marketing").not("archived_at", "is", null);
  done(client.slug, `/${id}`, error ? (error.code === "23505" ? "Já existe uma máquina com esse nome. Renomeie a outra antes de restaurar." : "Não foi possível restaurar a máquina.") : "Máquina restaurada, desligada. Ligue quando quiser.");
}
