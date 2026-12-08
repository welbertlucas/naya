"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DEFAULT_TEMPLATE, isLogoTone, templateInStepsFilter, validateSender, validateTemplate } from "@/lib/email-marketing-rules";
import { emailServiceProblem, senderPolicy } from "@/lib/email-marketing";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

// Marketing Digital → E-mail Marketing: remetente da empresa e templates. Permissão "automacoes" (o banco também confere, por RLS).
// Nunca repassa client_id/is_default/active do formulário: os updates são montados campo a campo.
const str = (form: FormData, key: string, max = 6000) => String(form.get(key) ?? "").trim().slice(0, max);
const BASE = "/campanhas/email-marketing";

async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug", 80);
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "automacoes" });
  if (!allowed) done(slug, BASE, "O seu perfil não tem acesso às máquinas e ao e-mail.");
  const { data: name } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, client, me: (name as string | null) ?? "Equipe" };
}
function done(slug: string, path: string, message: string): never {
  revalidatePath(`/c/${slug}/campanhas/email-marketing`, "layout");
  revalidatePath(`/c/${slug}/maquinas`, "layout");
  redirect(`/c/${slug}${path}${path.includes("?") ? "&" : "?"}aviso=${encodeURIComponent(message)}`);
}
const readTemplate = (form: FormData) =>
  validateTemplate({ name: str(form, "name", 200), subject: str(form, "subject", 400), body: str(form, "body"), button_label: str(form, "button_label", 200), button_url: str(form, "button_url", 600) });

export async function saveSender(form: FormData) {
  const { supabase, client, me } = await context(form);
  const off = emailServiceProblem();
  if (off) done(client.slug, BASE, off);
  const parsed = validateSender({ from_name: str(form, "from_name", 200), from_address: str(form, "from_address", 300), reply_to: str(form, "reply_to", 300) }, senderPolicy(), client.slug);
  if (!parsed.ok) done(client.slug, BASE, parsed.error);
  const { error } = await supabase.from("client_email_settings").upsert({ client_id: client.id, ...parsed.value, updated_by_name: me, updated_at: new Date().toISOString() });
  done(client.slug, BASE, error ? "Não foi possível salvar o remetente." : "Remetente salvo. Vale para todas as máquinas de e-mail da empresa.");
}

export async function saveLogoTone(form: FormData) {
  const { supabase, client, me } = await context(form);
  const tone = str(form, "logo_tone", 10);
  if (!isLogoTone(tone)) done(client.slug, BASE, "Escolha o fundo do cabeçalho: claro ou escuro.");
  const { error } = await supabase.from("client_email_settings").upsert({ client_id: client.id, logo_tone: tone, updated_by_name: me, updated_at: new Date().toISOString() });
  done(client.slug, BASE, error ? "Não foi possível salvar o logo do e-mail." : "Logo do e-mail salvo. Vale para todos os e-mails de marketing.");
}

export async function createTemplate(form: FormData) {
  const { supabase, client, me } = await context(form);
  const parsed = readTemplate(form);
  if (!parsed.ok) done(client.slug, `${BASE}/modelo/novo`, parsed.error);
  const { data, error } = await supabase.from("email_templates").insert({ client_id: client.id, ...parsed.value, created_by_name: me, updated_by_name: me }).select("id").single();
  if (error || !data) done(client.slug, `${BASE}/modelo/novo`, error?.code === "23505" ? "Já existe um template com esse nome." : "Não foi possível criar o template.");
  done(client.slug, `${BASE}/modelo/${data.id}`, "Template criado.");
}

export async function saveTemplate(form: FormData) {
  const { supabase, client, me } = await context(form);
  const id = str(form, "id", 40);
  const back = `${BASE}/modelo/${id}`;
  const parsed = readTemplate(form);
  if (!parsed.ok) done(client.slug, back, parsed.error);
  const { data, error } = await supabase.from("email_templates").update({ ...parsed.value, updated_by_name: me }).eq("id", id).eq("client_id", client.id).is("archived_at", null).select("id").maybeSingle();
  done(client.slug, back, error ? (error.code === "23505" ? "Já existe um template com esse nome." : "Não foi possível salvar o template.") : !data ? "Template não encontrado (ou arquivado)." : "Template salvo. Vale também para os envios que ainda estão na fila.");
}

export async function duplicateTemplate(form: FormData) {
  const { supabase, client, me } = await context(form);
  const id = str(form, "id", 40);
  const { data: t } = await supabase.from("email_templates").select("name, subject, body, button_label, button_url").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!t) done(client.slug, BASE, "Template não encontrado.");
  // Nome livre: “Nome (cópia)”, “Nome (cópia 2)”...
  const { data: names } = await supabase.from("email_templates").select("name").eq("client_id", client.id).is("archived_at", null);
  const taken = new Set((names ?? []).map((n) => String(n.name).toLowerCase()));
  let name = `${t.name} (cópia)`.slice(0, 80);
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${t.name.slice(0, 70)} (cópia ${i})`;
  const { data, error } = await supabase.from("email_templates").insert({ client_id: client.id, ...t, name, created_by_name: me, updated_by_name: me }).select("id").single();
  if (error || !data) done(client.slug, BASE, "Não foi possível duplicar o template.");
  done(client.slug, `${BASE}/modelo/${data.id}`, "Template duplicado. Ajuste o texto e salve.");
}

// Volta o texto do padrão da Naya ao original (o nome fica como está).
export async function restoreDefaultTemplate(form: FormData) {
  const { supabase, client, me } = await context(form);
  const id = str(form, "id", 40);
  const { data, error } = await supabase.from("email_templates").update({
    subject: DEFAULT_TEMPLATE.subject, body: DEFAULT_TEMPLATE.body, button_label: null, button_url: null, updated_by_name: me,
  }).eq("id", id).eq("client_id", client.id).eq("is_default", true).select("id").maybeSingle();
  done(client.slug, `${BASE}/modelo/${id}`, error || !data ? "Só o template padrão da Naya pode ser restaurado." : "Template padrão restaurado ao original.");
}

// Máquinas de e-mail LIGADAS que usam o template (para avisar antes de desativar ou arquivar).
async function machinesUsing(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, templateId: string) {
  const [{ data: marketing }, { data: steps }] = await Promise.all([
    supabase.from("automations").select("name").eq("client_id", clientId).eq("kind", "email_marketing").eq("email_template_id", templateId).eq("active", true).is("archived_at", null),
    supabase.from("automations").select("name").eq("client_id", clientId).eq("kind", "personalizada").contains("steps", templateInStepsFilter(templateId)).eq("active", true).is("archived_at", null),
  ]);
  return [...(marketing ?? []), ...(steps ?? [])].map((m) => String(m.name));
}

// Desativar / reativar / arquivar. Se há máquina ligada usando o template, pede confirmação listando quais
// (confirm=1 vem do botão da tela de confirmação). Desativado: novos usos barrados; as rodadas afetadas ficam
// "puladas — Template desativado"; outros canais não são afetados.
export async function setTemplateState(form: FormData) {
  const { supabase, client, me } = await context(form);
  const id = str(form, "id", 40);
  const action = str(form, "action", 20); // desativar | reativar | arquivar
  const back = `${BASE}/modelo/${id}`;
  const { data: t } = await supabase.from("email_templates").select("is_default, active, archived_at").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!t) done(client.slug, BASE, "Template não encontrado.");
  if (t.is_default && action !== "reativar") done(client.slug, back, "O template padrão da Naya não pode ser desativado nem arquivado. Edite-o ou restaure o original.");
  if (action === "reativar") {
    const { error } = await supabase.from("email_templates").update({ active: true, archived_at: null, updated_by_name: me }).eq("id", id).eq("client_id", client.id);
    done(client.slug, back, error ? (error.code === "23505" ? "Já existe um template ativo com esse nome." : "Não foi possível reativar.") : "Template reativado.");
  }
  if (action !== "desativar" && action !== "arquivar") done(client.slug, back, "Ação desconhecida.");
  const using = await machinesUsing(supabase, client.id, id);
  if (using.length && str(form, "confirm", 2) !== "1") done(client.slug, `${back}?confirmar=${action}`, `Atenção: ${using.length} ${plural(using.length, "máquina ligada usa", "máquinas ligadas usam")} este template: ${using.join(", ")}.`);
  const patch = action === "arquivar" ? { active: false, archived_at: new Date().toISOString(), updated_by_name: me } : { active: false, updated_by_name: me };
  const { error } = await supabase.from("email_templates").update(patch).eq("id", id).eq("client_id", client.id);
  done(client.slug, action === "arquivar" ? BASE : back, error ? "Não foi possível atualizar o template." : `${action === "arquivar" ? "Template arquivado" : "Template desativado"}.${using.length ? " As máquinas que o usam pulam os envios até você escolher outro." : ""}`);
}
