"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Nome e foto de quem está logado (vale para todos os clientes que a pessoa acessa).
export async function saveProfile(form: FormData) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const name = String(form.get("nome") ?? "").trim().slice(0, 80);
  const avatar = String(form.get("avatar") ?? "");
  const base = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/avatars/${auth.user!.id}/`;
  const avatarUrl = avatar === "" ? null : avatar.startsWith(base) ? avatar : auth.user!.user_metadata?.avatar_url ?? null;
  const signature = String(form.get("assinatura") ?? "").trim().slice(0, 60);
  const { error } = await supabase.auth.updateUser({ data: { full_name: name || null, avatar_url: avatarUrl, signature: signature || null, sign_messages: form.get("assinar") === "on",
    alert_sound: ["todas", "equipe", "desligado"].includes(String(form.get("som"))) ? String(form.get("som")) : "equipe" } });
  if (name) await createAdminClient().from("members").update({ name }).eq("user_id", auth.user!.id);
  revalidatePath("/", "layout");
  redirect(`/conta?aviso=${encodeURIComponent(error ? "Não foi possível salvar." : "Perfil salvo.")}`);
}
