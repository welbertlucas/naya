"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ALL_PERMS, PROFILE_PRESETS } from "@/lib/profiles";
import { accessGrantedEmail, accessGrantedSubject } from "@/lib/access-granted-email";
import { userIdByEmail } from "@/lib/auth-lookup";
import { sendEmail } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";
import { createImplicitClient } from "@/lib/supabase/implicit";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

// Usuários e permissões (portado do Motriz): só quem tem a permissão "equipe" (o dono e a equipe Naya).
const str = (form: FormData, key: string, max = 200) => String(form.get(key) ?? "").trim().slice(0, max);

async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug");
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "equipe" });
  if (!allowed) done(slug, "Só o dono do negócio mexe em usuários e permissões.");
  const [{ data: me }, { data: auth }, { data: owner }] = await Promise.all([
    supabase.rpc("my_name", { target: client.id }), supabase.auth.getUser(), supabase.rpc("can_manage_owner", { target: client.id }),
  ]);
  // F58: "equipe" não é o mesmo que dono. Só o dono (ou a equipe Naya) dá, tira ou convida com o perfil de Dono; o banco também trava.
  return { supabase, client, who: (me as string | null) ?? "Equipe", userId: auth.user?.id, isOwner: owner === true };
}
const OWNER_ONLY = "Só o dono da empresa pode dar, tirar ou convidar com o perfil de Dono.";
// O perfil escolhido (só desta empresa), com a marca de dono.
async function pickRole(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, id: string) {
  if (!id) return null;
  const { data } = await supabase.from("roles").select("id, is_owner").eq("client_id", clientId).eq("id", id).maybeSingle();
  return data;
}
function done(slug: string, message: string): never {
  revalidatePath(`/c/${slug}/configuracoes/usuarios`);
  redirect(`/c/${slug}/configuracoes/usuarios?aviso=${encodeURIComponent(message)}`);
}
const perms = (form: FormData) => form.getAll("perms").map(String).filter((p) => ALL_PERMS.includes(p));

// Perfis -----------------------------------------------------------------------
export async function createProfile(form: FormData) {
  const { supabase, client } = await context(form);
  const name = str(form, "name", 60);
  if (!name) done(client.slug, "Dê um nome ao perfil.");
  const preset = PROFILE_PRESETS.find((p) => p.name === str(form, "preset"));
  const { error } = await supabase.from("roles").insert({ client_id: client.id, name, description: str(form, "description", 200) || preset?.description || null, perms: preset?.perms ?? ["agenda", "clientes"] });
  done(client.slug, error ? "Não foi possível criar o perfil (já existe um com esse nome?)." : `Perfil “${name}” criado. Ajuste as telas que ele vê.`);
}

export async function addSuggestedProfiles(form: FormData) {
  const { supabase, client } = await context(form);
  const { data: existing } = await supabase.from("roles").select("name").eq("client_id", client.id);
  const have = new Set((existing ?? []).map((r) => r.name.toLowerCase()));
  const missing = PROFILE_PRESETS.filter((p) => !have.has(p.name.toLowerCase()));
  if (missing.length) await supabase.from("roles").insert(missing.map((p) => ({ client_id: client.id, name: p.name, description: p.description, perms: p.perms })));
  done(client.slug, missing.length ? `${missing.length} ${plural(missing.length, "perfil sugerido adicionado", "perfis sugeridos adicionados")}.` : "Os perfis sugeridos já existem.");
}

export async function saveProfile(form: FormData) {
  const { supabase, client } = await context(form);
  const { error } = await supabase.from("roles").update({ name: str(form, "name", 60) || "Perfil", description: str(form, "description", 200) || null, perms: perms(form) })
    .eq("id", str(form, "id")).eq("client_id", client.id).eq("is_owner", false);
  done(client.slug, error ? "Não foi possível salvar o perfil." : "Perfil salvo. Vale na próxima tela que as pessoas abrirem.");
}

export async function deleteProfile(form: FormData) {
  const { supabase, client } = await context(form);
  const id = str(form, "id");
  const { count } = await supabase.from("members").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("role_id", id);
  if ((count ?? 0) > 0) done(client.slug, "Este perfil está em uso. Troque o perfil das pessoas antes de excluir.");
  await supabase.from("roles").delete().eq("id", id).eq("client_id", client.id).eq("is_owner", false);
  done(client.slug, "Perfil excluído.");
}

// Usuários ---------------------------------------------------------------------
export async function setUserProfile(form: FormData) {
  const { supabase, client, userId: me, isOwner } = await context(form);
  const userId = str(form, "user_id");
  if (userId === me) done(client.slug, "Você não pode mudar o seu próprio perfil.");
  const role = await pickRole(supabase, client.id, str(form, "profile"));
  if (!role) done(client.slug, "Perfil inválido.");
  if (!isOwner) {
    const { data: current } = await supabase.from("members").select("roles:roles!members_role_id_fkey(is_owner)").eq("client_id", client.id).eq("user_id", userId).maybeSingle();
    if (role!.is_owner || (current?.roles as unknown as { is_owner: boolean } | null)?.is_owner) done(client.slug, OWNER_ONLY);
  }
  const { error } = await supabase.from("members").update({ role_id: role!.id }).eq("client_id", client.id).eq("user_id", userId);
  done(client.slug, error ? "Não foi possível trocar o perfil." : "Perfil do usuário atualizado.");
}

export async function inviteByEmail(form: FormData) {
  const { supabase, client, who, isOwner } = await context(form);
  const email = str(form, "email").toLowerCase();
  const name = str(form, "name", 80);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) done(client.slug, "Digite um e-mail válido.");
  const role = await pickRole(supabase, client.id, str(form, "profile"));
  if (!role) done(client.slug, "Escolha um perfil.");
  if (role!.is_owner && !isOwner) done(client.slug, OWNER_ONLY); // a gravação abaixo usa a chave do servidor: esta conferência é a trava aqui
  const admin = createAdminClient();
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");

  // F65: a mesma mensagem para quem já tem login e para quem não tem, para quem convida não descobrir quais e-mails têm conta na Naya.
  const sentMsg = `Acesso enviado para ${email}. A pessoa recebe um e-mail com o caminho para entrar.`;
  // Quem já tem login ganha acesso a esta empresa e recebe um e-mail avisando (busca direta no banco, sem o limite de 1.000 usuários).
  const existing = await userIdByEmail(admin, email).catch(() => undefined);
  if (existing === undefined) done(client.slug, "Não foi possível enviar o acesso agora. Tente de novo em instantes.");
  if (existing) {
    const { error: memberError } = await admin.from("members").insert({ user_id: existing, client_id: client.id, role_id: role!.id, name: name || null, email });
    if (memberError) done(client.slug, "Essa pessoa já tem acesso a esta empresa.");
    await sendEmail(email, accessGrantedSubject(client.name), accessGrantedEmail({ clientName: client.name, who, url: `${site}/login` }), { idempotencyKey: `naya-acesso-${client.id}-${existing}` }).catch(() => null);
    done(client.slug, sentMsg);
  }

  // Manda o convite por e-mail; a pessoa cria a própria senha pelo link.
  const { data: invited, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${site}/auth/callback`, data: { full_name: name || null } });
  if (!error && invited?.user?.id) {
    const { error: memberError } = await admin.from("members").insert({ user_id: invited.user.id, client_id: client.id, role_id: role!.id, name: name || null, email });
    done(client.slug, memberError ? "Essa pessoa já tem acesso a esta empresa." : sentMsg);
  }

  // O e-mail não saiu (o envio grátis tem limite por hora): cria um link de acesso só para essa pessoa, para mandar pelo WhatsApp.
  const { data: inv } = await supabase.from("invites").insert({
    client_id: client.id, role_id: role!.id, email, label: name ? `${name} (${email})` : email, max_uses: 1,
    expires_at: new Date(Date.now() + 7 * 86400000).toISOString(), created_by_name: who,
  }).select("token").single();
  if (!inv) done(client.slug, "Não foi possível criar o acesso.");
  revalidatePath(`/c/${client.slug}/configuracoes/usuarios`);
  redirect(`/c/${client.slug}/configuracoes/usuarios?link=${inv.token}&para=${encodeURIComponent(name || email)}`);
}

export async function removeUser(form: FormData) {
  const { supabase, client, userId: me, isOwner } = await context(form);
  const userId = str(form, "user_id");
  if (!userId || userId === me) done(client.slug, "Você não pode remover o seu próprio acesso.");
  if (!isOwner) {
    const { data: current } = await supabase.from("members").select("roles:roles!members_role_id_fkey(is_owner)").eq("client_id", client.id).eq("user_id", userId).maybeSingle();
    if ((current?.roles as unknown as { is_owner: boolean } | null)?.is_owner) done(client.slug, "Só o dono da empresa pode remover um dono.");
  }
  const { error } = await supabase.from("members").delete().eq("client_id", client.id).eq("user_id", userId);
  done(client.slug, error ? "Não foi possível remover o acesso." : "Acesso removido.");
}

// Acessos reservas (link preso ao e-mail, criado quando o e-mail automático não sai) ------------
export async function disableInvite(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("invites").update({ active: false }).eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, "Acesso pendente cancelado.");
}

// Setores (departamentos) ------------------------------------------------------------
export async function createDepartment(form: FormData) {
  const { supabase, client } = await context(form);
  const name = str(form, "name", 60);
  if (!name) done(client.slug, "Dê um nome ao setor.");
  const { error } = await supabase.from("departments").insert({ client_id: client.id, name });
  done(client.slug, error ? "Esse setor já existe." : `Setor “${name}” criado.`);
}

export async function deleteDepartment(form: FormData) {
  const { supabase, client } = await context(form);
  await supabase.from("departments").delete().eq("id", str(form, "id")).eq("client_id", client.id);
  done(client.slug, "Setor removido. As pessoas dele ficam sem setor.");
}

export async function setUserDepartment(form: FormData) {
  const { supabase, client } = await context(form);
  const dept = str(form, "department_id") || null;
  await supabase.from("members").update({ department_id: dept }).eq("client_id", client.id).eq("user_id", str(form, "user_id"));
  done(client.slug, "Setor da pessoa atualizado.");
}

// F47: quem recebe o e-mail "WhatsApp por QR Code desconectado". Só muda a marcação da pessoa nesta empresa (client_id da sessão, RLS de "equipe").
export async function setGatewayAlert(form: FormData) {
  const { supabase, client } = await context(form);
  const on = form.get("gateway_alert") === "on";
  const { data } = await supabase.from("members").update({ gateway_alert: on }).eq("client_id", client.id).eq("user_id", str(form, "user_id")).select("user_id");
  done(client.slug, !data?.length ? "Não foi possível salvar." : on ? "Essa pessoa vai receber o aviso de WhatsApp desconectado." : "Essa pessoa não recebe mais o aviso de WhatsApp desconectado.");
}

// Editar usuário: o nome dele nesta empresa (é o que aparece nas assinaturas e em "quem fez").
export async function updateMember(form: FormData) {
  const { supabase, client } = await context(form);
  const userId = str(form, "user_id");
  const name = str(form, "name", 80);
  if (!name) done(client.slug, "Escreva o nome.");
  const { data } = await supabase.from("members").update({ name }).eq("client_id", client.id).eq("user_id", userId).select("user_id");
  done(client.slug, data?.length ? `Nome atualizado para ${name}.` : "Não foi possível salvar.");
}

// Manda para a pessoa o e-mail para criar uma senha nova (o dono nunca vê nem define a senha de ninguém).
export async function sendMemberPasswordLink(form: FormData) {
  const { supabase, client } = await context(form);
  const { data: m } = await supabase.from("members").select("email").eq("client_id", client.id).eq("user_id", str(form, "user_id")).maybeSingle();
  if (!m?.email) done(client.slug, "Esse usuário não tem e-mail cadastrado.");
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const { error } = await createImplicitClient().auth.resetPasswordForEmail(m.email, { redirectTo: `${site}/auth/callback` });
  done(client.slug, error ? (error.status === 429 ? "Muitos e-mails em pouco tempo. Tente de novo em uma hora." : "Não foi possível enviar o e-mail.") : `E-mail para criar senha nova enviado para ${m.email}.`);
}
