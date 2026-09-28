"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getClientBySlug, realPerms, VIEW_AS_COOKIE } from "@/lib/data";

// "Ver como" um perfil (só o dono ou a equipe Naya). Vazio = volta para a própria visão.
export async function setViewAs(form: FormData) {
  const slug = String(form.get("slug") ?? "");
  const roleId = String(form.get("role_id") ?? "").slice(0, 40);
  const client = await getClientBySlug(slug);
  const store = await cookies();
  if (!roleId || !(await realPerms(client.id)).includes("*")) store.delete(VIEW_AS_COOKIE);
  else store.set(VIEW_AS_COOKIE, `${client.id}:${roleId}`, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 8 * 3600 });
  redirect(`/c/${slug}`);
}
