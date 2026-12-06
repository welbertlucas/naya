"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Cadastro pelo link reserva (quando o e-mail automático não sai): só a pessoa cadastrada entra. O convite é preso ao e-mail que
// quem tem a permissão "equipe" cadastrou (decisão do dono de 06/12/2026); links abertos, sem e-mail, não valem mais.
async function validInvite(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const admin = createAdminClient();
  const { data: inv } = await admin.from("invites").select("id, client_id, role_id, email, max_uses, uses, expires_at, active, clients:clients!invites_client_id_fkey(slug)").eq("token", token).maybeSingle();
  if (!inv || !inv.active || !inv.email || (inv.expires_at && inv.expires_at < new Date().toISOString()) || (inv.max_uses && inv.uses >= inv.max_uses)) return null;
  return { ...inv, email: inv.email as string, slug: (inv.clients as unknown as { slug: string }).slug };
}

async function join(inv: NonNullable<Awaited<ReturnType<typeof validInvite>>>, userId: string, name: string, email: string) {
  const admin = createAdminClient();
  // F65: marca o uso de uma vez só no banco (dois acessos ao mesmo tempo não usam o mesmo convite duas vezes).
  const { data: used } = await admin.rpc("use_invite", { p_invite: inv.id });
  if (used !== true) return false;
  const { error } = await admin.from("members").insert({ user_id: userId, client_id: inv.client_id, role_id: inv.role_id, name, email });
  return !error;
}

export async function signUpWithInvite(form: FormData) {
  const token = String(form.get("token") ?? "");
  const back = (erro: string): never => redirect(`/convite/${token}?erro=${erro}`);
  const inv = await validInvite(token);
  if (!inv) back("link");
  const name = String(form.get("nome") ?? "").trim().slice(0, 80);
  const email = inv!.email; // o e-mail é o que foi cadastrado, nunca o digitado
  const password = String(form.get("senha") ?? "");
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back("dados");
  if (password.length < 8) back("senha");
  if (password !== String(form.get("confirmar") ?? "")) back("diferente");
  const admin = createAdminClient();
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
  if (error || !created.user) back(error?.message?.toLowerCase().includes("already") || error?.status === 422 ? "existe" : "falha");
  if (!(await join(inv!, created.user!.id, name, email))) back("falha");
  const supabase = await createClient();
  await supabase.auth.signInWithPassword({ email, password });
  redirect(`/c/${inv!.slug}`);
}

// Já tem login e está entrando: só aceita o convite.
export async function acceptInvite(form: FormData) {
  const token = String(form.get("token") ?? "");
  const inv = await validInvite(token);
  if (!inv) redirect(`/convite/${token}?erro=link`);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect(`/convite/${token}`);
  const meta = (data.user!.user_metadata ?? {}) as { full_name?: string };
  const { data: already } = await createAdminClient().from("members").select("user_id").eq("client_id", inv!.client_id).eq("user_id", data.user!.id).maybeSingle();
  if (data.user!.email?.toLowerCase() !== inv!.email) redirect(`/convite/${token}?erro=outro`);
  if (!already && !(await join(inv!, data.user!.id, meta.full_name ?? data.user!.email!.split("@")[0], data.user!.email!))) redirect(`/convite/${token}?erro=falha`);
  redirect(`/c/${inv!.slug}`);
}
