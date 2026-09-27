"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Cadastro pelo link de convite (portado do Motriz): cria o acesso (ou usa o login atual), com o perfil do convite, e entra.
async function validInvite(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const admin = createAdminClient();
  const { data: inv } = await admin.from("invites").select("id, client_id, role_id, max_uses, uses, expires_at, active, clients:clients!invites_client_id_fkey(slug)").eq("token", token).maybeSingle();
  if (!inv || !inv.active || (inv.expires_at && inv.expires_at < new Date().toISOString()) || (inv.max_uses && inv.uses >= inv.max_uses)) return null;
  return { ...inv, slug: (inv.clients as unknown as { slug: string }).slug };
}

async function join(inv: NonNullable<Awaited<ReturnType<typeof validInvite>>>, userId: string, name: string, email: string) {
  const admin = createAdminClient();
  const { error } = await admin.from("members").insert({ user_id: userId, client_id: inv.client_id, role_id: inv.role_id, name, email });
  if (!error) await admin.from("invites").update({ uses: inv.uses + 1 }).eq("id", inv.id);
  return !error;
}

export async function signUpWithInvite(form: FormData) {
  const token = String(form.get("token") ?? "");
  const back = (erro: string): never => redirect(`/convite/${token}?erro=${erro}`);
  const inv = await validInvite(token);
  if (!inv) back("link");
  const name = String(form.get("nome") ?? "").trim().slice(0, 80);
  const email = String(form.get("email") ?? "").trim().toLowerCase();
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
  if (!already && !(await join(inv!, data.user!.id, meta.full_name ?? data.user!.email!.split("@")[0], data.user!.email!))) redirect(`/convite/${token}?erro=falha`);
  redirect(`/c/${inv!.slug}`);
}
