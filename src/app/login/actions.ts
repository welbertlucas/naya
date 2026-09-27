"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createImplicitClient } from "@/lib/supabase/implicit";
import { createClient } from "@/lib/supabase/server";

async function origin() {
  return (await headers()).get("origin") ?? process.env.NEXT_PUBLIC_SITE_URL;
}

// Entrar com e-mail e senha (sem depender de e-mail a cada acesso).
export async function signInWithPassword(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!email.includes("@") || !password) redirect("/login?erro=senha");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  redirect(error ? `/login?erro=senha&email=${encodeURIComponent(email)}` : "/painel");
}

// Link de acesso por e-mail. Funciona em qualquer navegador (o link cai em /auth/callback).
export async function sendMagicLink(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email.includes("@")) redirect("/login?modo=link&erro=email");
  const { error } = await createImplicitClient().auth.signInWithOtp({
    email,
    // Só entra quem já foi convidado (pela equipe Naya ou por um link de convite).
    options: { emailRedirectTo: `${await origin()}/auth/callback`, shouldCreateUser: false },
  });
  redirect(error ? `/login?modo=link&erro=${error.status === 429 ? "limite" : "envio"}` : "/login?enviado=1");
}

// Criar ou trocar a senha: manda um link que abre a tela de nova senha.
export async function sendPasswordLink(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email.includes("@")) redirect("/login?modo=senha-nova&erro=email");
  const { error } = await createImplicitClient().auth.resetPasswordForEmail(email, { redirectTo: `${await origin()}/auth/callback` });
  redirect(error ? `/login?modo=senha-nova&erro=${error.status === 429 ? "limite" : "envio"}` : "/login?enviado=senha");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
