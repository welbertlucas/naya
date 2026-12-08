"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { artPublicUrl } from "@/lib/art-sign";
import { writeArt } from "@/lib/art-text";
import { EMPTY_CONTENT } from "@/lib/arts";
import { type Audience, audienceFromForm, isAudience } from "@/lib/campaign-audience";
import { audienceRows } from "@/lib/campaigns";
import { OBJECTIVES } from "@/lib/copies";
import { getBrand } from "@/lib/brand-kit-data";
import { SMART_LISTS } from "@/lib/radar";
import { audienceUsesDebt, DEBT_AUDIENCE_MESSAGE } from "@/lib/audience-resolve";
import { campaignMachineName, campaignSchedule } from "@/lib/campaign-email-rules";
import { emailServiceProblem, getSender, previewAudience, senderPolicy, senderProblem, startDueExecutions } from "@/lib/email-marketing";
import { marketingVarsProblem } from "@/lib/email-marketing-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { contactVars, renderTemplate } from "@/lib/templates";
import { plural } from "@/lib/format";

// Criador de campanhas: legenda → arte → público → disparo. Permissão "campanhas" (o banco também confere).

const str = (form: FormData, key: string, max = 500) => String(form.get(key) ?? "").trim().slice(0, max);
async function context(form: FormData) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", str(form, "slug")).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "campanhas" });
  if (allowed !== true) throw new Error("Sem acesso às campanhas");
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, who: (me as string | null) ?? "Equipe" };
}
function go(slug: string, path: string, message?: string): never {
  revalidatePath(`/c/${slug}/campanhas/criador`, "layout");
  redirect(`/c/${slug}/campanhas/criador${path}${message ? `${path.includes("?") ? "&" : "?"}aviso=${encodeURIComponent(message)}` : ""}`);
}
async function editable(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, id: string) {
  const { data } = await supabase.from("campaigns").select("id, status").eq("id", id).eq("client_id", clientId).maybeSingle();
  return data && data.status === "rascunho" ? data : null;
}

export async function createCampaign(form: FormData) {
  const { supabase, client, who } = await context(form);
  const name = str(form, "name", 120) || "Nova campanha";
  const channel = str(form, "channel", 10) === "email" ? "email" : "whatsapp"; // M1: Campanhas ganhou o canal e-mail
  const { data, error } = await supabase.from("campaigns").insert({ client_id: client.id, name, channel, created_by_name: who }).select("id").single();
  if (error || !data) go(client.slug, "", "Não foi possível criar a campanha.");
  go(client.slug, `/${data.id}?passo=1`);
}

// Passo 1 da campanha de e-mail: o template (o texto do e-mail vem dele). O template tem de ser da empresa, estar ativo e só usar variáveis de contato.
// Quem cuida só das campanhas lê o template pelo serviço (a regra do banco dos templates é a do E-mail Marketing), depois de a permissão de campanhas ser conferida.
export async function saveEmailTemplate(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id");
  if (!(await editable(supabase, client.id, id))) go(client.slug, `/${id}`, "Essa campanha já foi disparada e não pode mudar.");
  const { data: camp } = await supabase.from("campaigns").select("channel").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (camp?.channel !== "email") go(client.slug, `/${id}?passo=1`, "Esta campanha é de WhatsApp.");
  const { data: t } = await createAdminClient().from("email_templates").select("id, name, subject, body, button_label, active, archived_at").eq("id", str(form, "template_id", 40)).eq("client_id", client.id).maybeSingle();
  if (!t) go(client.slug, `/${id}?passo=1`, "Escolha o template do e-mail.");
  if (!t.active || t.archived_at) go(client.slug, `/${id}?passo=1`, "O template escolhido está desativado. Escolha outro.");
  const bad = marketingVarsProblem(`${t.subject}\n${t.body}\n${t.button_label ?? ""}`);
  if (bad.length) go(client.slug, `/${id}?passo=1`, `O template “${t.name}” usa ${bad.map((k) => `{${k}}`).join(", ")}, que só existe em máquinas de atendimento. Escolha outro.`);
  await supabase.from("campaigns").update({ email_template_id: t.id, name: str(form, "name", 120) || "Nova campanha", updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id);
  go(client.slug, `/${id}?passo=3`);
}

// R2 (docs/DESENHO_RADAR_CAMPANHAS.md): "Criar campanha com esta lista", no Radar. Cria o rascunho já com o público escolhido (lista pronta ou filtro salvo) e abre o passo 1.
export async function createCampaignFromList(form: FormData) {
  const { supabase, client, who } = await context(form);
  const audience = audienceFromForm(form, SMART_LISTS.map((l) => l.key));
  if (!audience || (audience.type !== "lista" && audience.type !== "filtro")) go(client.slug, "", "Escolha uma lista do Radar.");
  let title = SMART_LISTS.find((l) => audience!.type === "lista" && l.key === audience.list)?.title;
  if (audience!.type === "filtro") {
    const { data: f } = await supabase.from("crm_filters").select("name").eq("id", audience.filter_id).eq("client_id", client.id).maybeSingle();
    if (!f) go(client.slug, "", "Filtro não encontrado.");
    title = f.name;
  }
  const { data, error } = await supabase.from("campaigns").insert({ client_id: client.id, name: `Campanha: ${title}`.slice(0, 120), audience, created_by_name: who }).select("id").single();
  if (error || !data) go(client.slug, "", "Não foi possível criar a campanha.");
  go(client.slug, `/${data.id}?passo=1`);
}

// Passo 1: a mensagem (uma das legendas geradas ou escrita à mão).
export async function saveMessage(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id");
  if (!(await editable(supabase, client.id, id))) go(client.slug, `/${id}`, "Essa campanha já foi disparada e não pode mudar.");
  const message = str(form, "message", 2000);
  if (!message) go(client.slug, `/${id}?passo=1`, "Escreva ou escolha a mensagem.");
  const objective = str(form, "objective", 30);
  await supabase.from("campaigns").update({
    message, objective: objective in OBJECTIVES ? objective : null, name: str(form, "name", 120) || "Nova campanha", updated_at: new Date().toISOString(),
  }).eq("id", id).eq("client_id", client.id);
  go(client.slug, `/${id}?passo=2`);
}

// Passo 2: arte escolhida, criada na hora ou nenhuma.
export async function saveArtChoice(form: FormData) {
  const { supabase, client, who } = await context(form);
  const id = str(form, "id");
  if (!(await editable(supabase, client.id, id))) go(client.slug, `/${id}`, "Essa campanha já foi disparada e não pode mudar.");
  let artId: string | null = str(form, "art_id") || null;
  const prompt = str(form, "prompt", 1500);
  if (prompt) {
    const draft = writeArt(prompt, ["whatsapp_campanha"], await getBrand(client.id), client.name, "");
    const { data } = await supabase.from("content_arts").insert({
      client_id: client.id, title: draft.title, prompt, placements: ["whatsapp_campanha"], template: draft.template, content: draft.content, captions: draft.captions,
      hashtags: draft.hashtags, made_by_ai: false, created_by_name: who, updated_by_name: who,
    }).select("id").single();
    artId = data?.id ?? null;
    if (!artId) go(client.slug, `/${id}?passo=2`, "Não foi possível criar a arte.");
  } else if (artId) {
    const { data } = await supabase.from("content_arts").select("id").eq("id", artId).eq("client_id", client.id).maybeSingle();
    if (!data) go(client.slug, `/${id}?passo=2`, "Arte não encontrada.");
  }
  await supabase.from("campaigns").update({ art_id: artId, updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id);
  go(client.slug, `/${id}?passo=${prompt ? "2&nova=1" : "3"}`, prompt ? "Arte criada. Confira abaixo (dá para ajustar no Criador de artes) e avance." : undefined);
}

// Quem já tem a imagem pronta: cria uma arte em branco, já ligada à campanha, e manda para o Criador de artes anexar a foto.
export async function attachBlankArt(form: FormData) {
  const { supabase, client, who } = await context(form);
  const id = str(form, "id");
  if (!(await editable(supabase, client.id, id))) go(client.slug, `/${id}`, "Essa campanha já foi disparada e não pode mudar.");
  const { data, error } = await supabase.from("content_arts").insert({
    client_id: client.id, title: "Minha imagem", placements: ["whatsapp_campanha"], template: "foto", content: EMPTY_CONTENT, captions: {}, hashtags: [],
    made_by_ai: false, created_by_name: who, updated_by_name: who,
  }).select("id").single();
  if (error || !data) go(client.slug, `/${id}?passo=2`, "Não foi possível criar o espaço para a imagem.");
  await supabase.from("campaigns").update({ art_id: data.id, updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id);
  redirect(`/c/${client.slug}/campanhas/artes/${data.id}?aviso=${encodeURIComponent("Anexe a sua foto aqui. Depois volte na campanha para avançar.")}`);
}

// Passo 3: o público.
export async function saveAudience(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id");
  if (!(await editable(supabase, client.id, id))) go(client.slug, `/${id}`, "Essa campanha já foi disparada e não pode mudar.");
  const audience = audienceFromForm(form, SMART_LISTS.map((l) => l.key));
  if (!audience) go(client.slug, `/${id}?passo=3`, "Escolha para quem vai a campanha.");
  // R1: quem monta público é o Radar. Campanhas antigas com público "criado agora" seguem valendo, mas não se cria outro assim.
  if (audience.type === "novo") go(client.slug, `/${id}?passo=3`, "Crie o filtro no Radar e escolha-o aqui.");
  if (await audienceUsesDebt(supabase, client.id, audience)) go(client.slug, `/${id}?passo=3`, DEBT_AUDIENCE_MESSAGE); // G4: cobrança só pela tela de Cobranças
  await supabase.from("campaigns").update({ audience, updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id);
  go(client.slug, `/${id}?passo=${str(form, "stay") ? "3" : "4"}`);
}

// Passo 4: disparo agora ou agendado. Cada contato recebe a mensagem com o próprio nome; a arte vai junto.
export async function dispatchCampaign(form: FormData) {
  const { supabase, client, who } = await context(form);
  const id = str(form, "id");
  const { data: c } = await supabase.from("campaigns").select("id, name, message, art_id, audience, status, channel, email_template_id").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!c || c.status !== "rascunho") go(client.slug, `/${id}`, "Essa campanha já foi disparada.");
  const isEmail = c.channel === "email";
  if (isEmail ? !c.email_template_id : !c.message) go(client.slug, `/${id}?passo=1`, isEmail ? "Falta o template do e-mail." : "Falta a mensagem.");
  if (!isAudience(c.audience)) go(client.slug, `/${id}?passo=3`, "Falta escolher o público.");
  if (await audienceUsesDebt(supabase, client.id, c.audience)) go(client.slug, `/${id}?passo=3`, DEBT_AUDIENCE_MESSAGE); // o filtro pode ter ganhado a condição depois de escolhido
  let sendAfter: string | null = null;
  if (str(form, "when") === "agendar") {
    const local = str(form, "scheduled_for", 20); // "2026-10-05T09:00" no horário de Brasília
    const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? Date.parse(`${local}:00-03:00`) : NaN;
    if (!Number.isFinite(t) || t < Date.now() + 5 * 60000) go(client.slug, `/${id}?passo=4`, "Escolha uma data e hora futuras para o envio.");
    sendAfter = new Date(t).toISOString();
  }
  if (isEmail) return dispatchEmailCampaign({ client, who, campaign: { id: c.id, name: c.name, audience: c.audience, email_template_id: c.email_template_id! }, sendAfter });
  const { rows } = await audienceRows(client.id, c.audience);
  if (!rows.length) go(client.slug, `/${id}?passo=3`, "Ninguém nesse público agora. Escolha outro.");
  const vars = await contactVars(client.id, rows.map((r) => r.id), { referral: /\{(link_indicacao|recompensa|presente_amigo|painel_indicacao)\}/.test(c.message) });
  const media = c.art_id ? artPublicUrl(c.art_id, "quadrado") : null;
  const { error } = await supabase.from("crm_tasks").insert(rows.map((r) => ({
    client_id: client.id, contact_id: r.id, kind: "mensagem_ia", reason: `Campanha: ${c.name}`, message: renderTemplate(c.message!, vars.get(r.id) ?? {}),
    media_url: media, campaign_id: c.id, send_after: sendAfter, created_by_name: who,
  })));
  if (error) go(client.slug, `/${id}?passo=4`, "Não foi possível colocar a campanha na fila.");
  await supabase.from("campaigns").update({
    status: sendAfter ? "agendada" : "na_fila", scheduled_for: sendAfter, recipients: rows.length, queued_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq("id", id).eq("client_id", client.id);
  go(client.slug, `/${id}`, sendAfter
    ? `Campanha agendada para ${rows.length} ${plural(rows.length, "contato", "contatos")}. ${plural(rows.length, "A mensagem sai", "As mensagens saem")} no horário escolhido, quando os canais estiverem conectados.`
    : `${rows.length} ${plural(rows.length, "mensagem", "mensagens")} na fila. ${plural(rows.length, "Sai", "Saem")} pelo canal de cada contato quando os canais estiverem conectados.`);
}

// Campanha de e-mail (M1): confere o template, o remetente e o público e cria a máquina de uso único que o motor do E-mail Marketing executa (descadastro, horário de silêncio,
// teto diário e frequência valem como em qualquer e-mail de marketing). O serviço faz a escrita porque as máquinas de e-mail pedem a permissão de Máquinas, mas só depois de a
// permissão de campanhas ter sido conferida em context(); o que entra na máquina sai da campanha e da empresa conferida, nunca do formulário.
async function dispatchEmailCampaign({ client, who, campaign, sendAfter }: {
  client: { id: string; slug: string }; who: string; campaign: { id: string; name: string; audience: Audience; email_template_id: string }; sendAfter: string | null;
}): Promise<never> {
  const id = campaign.id;
  const admin = createAdminClient();
  const stop: (message: string, step?: number) => never = (message, step = 4) => go(client.slug, `/${id}?passo=${step}`, message);
  if (emailServiceProblem()) stop("O envio de e-mail ainda não está ligado nesta instalação. Fale com a equipe da Naya.");
  const problem = senderProblem(await getSender(admin, client.id), senderPolicy(), client.slug);
  if (problem) stop(`${problem} Configure em Marketing Digital › E-mail Marketing.`);
  const { data: t } = await admin.from("email_templates").select("id, name, subject, body, button_label, active, archived_at").eq("id", campaign.email_template_id).eq("client_id", client.id).maybeSingle();
  if (!t || !t.active || t.archived_at) stop("O template do e-mail não está mais disponível. Escolha outro no passo 1.", 1);
  const bad = marketingVarsProblem(`${t.subject}\n${t.body}\n${t.button_label ?? ""}`);
  if (bad.length) stop(`O template “${t.name}” usa ${bad.map((k) => `{${k}}`).join(", ")}, que só existe em máquinas de atendimento. Escolha outro.`, 1);
  const preview = await previewAudience(admin, client.id, campaign.audience);
  if (preview.estimate.willSend < 1) stop("Ninguém desse público tem e-mail válido e aceita receber. Escolha outro público.", 3);
  const { data: already } = await admin.from("automations").select("id").eq("campaign_id", id).limit(1).maybeSingle();
  if (already) stop("Essa campanha já foi disparada.");

  const schedule = campaignSchedule(sendAfter);
  const firstRun = sendAfter ?? new Date().toISOString();
  const { data: machine, error } = await admin.from("automations").insert({
    client_id: client.id, kind: "email_marketing", name: campaignMachineName(campaign.name, id), email_template_id: t.id, audience: campaign.audience, schedule,
    min_interval_days: 1, channels: ["email"], steps: [], active: true, managed: false, next_run_at: firstRun, campaign_id: id, created_by_name: who, updated_by_name: who,
  }).select("id").single();
  if (error || !machine) stop("Não foi possível colocar a campanha na fila.");
  await patchCampaign(admin, id, client.id, { status: sendAfter ? "agendada" : "na_fila", scheduled_for: sendAfter, recipients: preview.estimate.willSend, queued_at: new Date().toISOString() });
  if (!sendAfter) after(() => startDueExecutions(machine.id));
  go(client.slug, `/${id}`, sendAfter
    ? `Campanha agendada para cerca de ${preview.estimate.willSend} ${plural(preview.estimate.willSend, "contato", "contatos")} com e-mail. ${plural(preview.estimate.willSend, "O e-mail sai", "Os e-mails saem")} a partir do horário escolhido.`
    : `Campanha começando: cerca de ${preview.estimate.willSend} ${plural(preview.estimate.willSend, "e-mail sai", "e-mails saem")} aos poucos, respeitando o horário de silêncio e o teto diário.`);
}
async function patchCampaign(admin: ReturnType<typeof createAdminClient>, id: string, clientId: string, patch: Record<string, unknown>) {
  await admin.from("campaigns").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", clientId);
}

// Cancela o que ainda não saiu.
export async function cancelCampaign(form: FormData) {
  const { supabase, client, who } = await context(form);
  const id = str(form, "id");
  await supabase.from("crm_tasks").update({ status: "cancelada", done_at: new Date().toISOString(), done_by_name: who }).eq("client_id", client.id).eq("campaign_id", id).eq("status", "fila");
  await supabase.from("campaigns").update({ status: "cancelada", updated_at: new Date().toISOString() }).eq("id", id).eq("client_id", client.id).neq("status", "rascunho");
  // M1: campanha de e-mail: desliga a máquina dela e cancela os e-mails que ainda estão na fila (os já enviados ficam).
  const admin = createAdminClient();
  const { data: machine } = await admin.from("automations").select("id").eq("campaign_id", id).eq("client_id", client.id).maybeSingle();
  if (machine) {
    await admin.from("automations").update({ active: false, next_run_at: null }).eq("id", machine.id).eq("client_id", client.id);
    await admin.from("automation_runs").update({ status: "cancelado" }).eq("automation_id", machine.id).eq("client_id", client.id).eq("status", "agendado");
  }
  go(client.slug, `/${id}`, "Campanha cancelada. As mensagens que ainda não tinham saído foram retiradas da fila.");
}

export async function deleteCampaign(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("campaigns").delete().eq("id", str(form, "id")).eq("client_id", client.id).eq("status", "rascunho");
  go(client.slug, "", "Rascunho excluído.");
}

// Duplica (para repetir uma campanha que deu certo).
export async function duplicateCampaign(form: FormData) {
  const { supabase, client, who } = await context(form);
  const { data: c } = await supabase.from("campaigns").select("name, objective, channel, message, art_id, audience, email_template_id").eq("id", str(form, "id")).eq("client_id", client.id).maybeSingle();
  if (!c) go(client.slug, "", "Campanha não encontrada.");
  const { data } = await supabase.from("campaigns").insert({ ...c, client_id: client.id, name: `${c.name} (cópia)`.slice(0, 120), created_by_name: who }).select("id").single();
  go(client.slug, data ? `/${data.id}?passo=4` : "", data ? "Cópia criada. Confira e dispare." : "Não foi possível duplicar.");
}
