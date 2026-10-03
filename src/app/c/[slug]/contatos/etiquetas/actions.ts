"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { normalizeTag } from "@/lib/tag-rules";
import { createClient } from "@/lib/supabase/server";

// Renomear/juntar e apagar etiqueta de todos os contatos da empresa. Permissão "clientes" (o banco também confere, nas funções).
const str = (form: FormData, key: string, max = 60) => String(form.get(key) ?? "").trim().slice(0, max);
function done(slug: string, message: string): never {
  revalidatePath(`/c/${slug}/contatos`, "layout");
  redirect(`/c/${slug}/contatos/etiquetas?aviso=${encodeURIComponent(message)}`);
}
async function context(form: FormData) {
  const supabase = await createClient();
  const slug = str(form, "slug", 80);
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "clientes" });
  if (allowed !== true) done(slug, "O seu perfil não tem acesso aos contatos.");
  return { supabase, client };
}

export async function renameTag(form: FormData) {
  const { supabase, client } = await context(form);
  const old = str(form, "tag"), next = normalizeTag(str(form, "novo"));
  if (!next) done(client.slug, "Escreva o novo nome da etiqueta.");
  if (next === old) done(client.slug, "O nome é o mesmo: nada mudou.");
  const { data: counts } = await supabase.rpc("contact_tag_counts", { target: client.id });
  const exists = ((counts ?? []) as { tag: string }[]).some((c) => c.tag === next);
  const { data, error } = await supabase.rpc("rename_contact_tag", { target: client.id, old_tag: old, new_tag: next });
  if (error) done(client.slug, "Não foi possível renomear a etiqueta.");
  done(client.slug, `${exists ? `“${old}” juntada com “${next}”` : `“${old}” agora é “${next}”`} em ${data} ${data === 1 ? "contato" : "contatos"}.`);
}

export async function deleteTag(form: FormData) {
  const { supabase, client } = await context(form);
  const tag = str(form, "tag");
  const { data, error } = await supabase.rpc("delete_contact_tag", { target: client.id, old_tag: tag });
  if (error) done(client.slug, "Não foi possível apagar a etiqueta.");
  done(client.slug, `Etiqueta “${tag}” removida de ${data} ${data === 1 ? "contato" : "contatos"}. Os contatos continuam cadastrados.`);
}
