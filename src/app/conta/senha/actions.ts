"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function updatePassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 8) redirect("/conta/senha?erro=curta");
  if (password !== confirm) redirect("/conta/senha?erro=diferente");
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  redirect(error ? `/conta/senha?erro=${error.code === "same_password" ? "igual" : error.code === "weak_password" ? "fraca" : "falha"}` : "/conta/senha?ok=1");
}
