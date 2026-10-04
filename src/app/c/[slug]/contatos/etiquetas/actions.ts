"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Etiquetas como cadastro próprio: criar, editar, juntar, arquivar e excluir. Permissão "clientes". Quem confere de verdade as regras
// (nome único, dependências em Máquinas/campanhas/filtros, permissão) são as funções do banco; aqui só chamamos e traduzimos o aviso.
const str = (form: FormData, key: string, max = 200) => String(form.get(key) ?? "").trim().slice(0, max);
function done(slug: string, message: string): never {
  revalidatePath(`/c/${slug}`, "layout");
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
const say = (e: { message?: string } | null) => (e?.message && !/^(permission|new row|duplicate)/i.test(e.message) ? e.message : "Não foi possível concluir. Tente de novo.");
const COLOR = /^#[0-9a-fA-F]{6}$/;

export async function createTag(form: FormData) {
  const { supabase, client } = await context(form);
  const color = str(form, "cor", 7);
  const { error } = await supabase.rpc("tag_create", { target: client.id, new_name: str(form, "nome", 30), new_color: COLOR.test(color) ? color : "#64748b", new_description: str(form, "descricao") || null });
  done(client.slug, error ? say(error) : `Etiqueta “${str(form, "nome", 30).toLowerCase()}” criada.`);
}

export async function updateTag(form: FormData) {
  const { supabase, client } = await context(form);
  const color = str(form, "cor", 7);
  const { data, error } = await supabase.rpc("tag_update", { target: client.id, tag_id: str(form, "id", 40), new_name: str(form, "nome", 30), new_color: COLOR.test(color) ? color : "", new_description: str(form, "descricao") || null });
  done(client.slug, error ? say(error) : Number(data) > 0 ? `Etiqueta atualizada em ${data} ${Number(data) === 1 ? "contato" : "contatos"}.` : "Etiqueta atualizada.");
}

export async function mergeTags(form: FormData) {
  const { supabase, client } = await context(form);
  const { data, error } = await supabase.rpc("tag_merge", { target: client.id, from_id: str(form, "id", 40), into_id: str(form, "destino", 40) });
  done(client.slug, error ? say(error) : `Etiquetas juntadas: ${data} ${Number(data) === 1 ? "contato passou" : "contatos passaram"} para a etiqueta escolhida.`);
}

export async function archiveTag(form: FormData) {
  const { supabase, client } = await context(form);
  const archive = str(form, "arquivar", 5) === "1";
  const { error } = await supabase.rpc("tag_archive", { target: client.id, tag_id: str(form, "id", 40), archive });
  done(client.slug, error ? say(error) : archive ? "Etiqueta arquivada. Os contatos continuam com ela, mas ela não aparece mais para escolher." : "Etiqueta reativada.");
}

export async function deleteTag(form: FormData) {
  const { supabase, client } = await context(form);
  if (str(form, "confirmo", 5) !== "on") done(client.slug, "Marque a confirmação para excluir a etiqueta.");
  const { data, error } = await supabase.rpc("tag_delete", { target: client.id, tag_id: str(form, "id", 40) });
  done(client.slug, error ? say(error) : `Etiqueta excluída e retirada de ${data} ${Number(data) === 1 ? "contato" : "contatos"}. Os contatos continuam cadastrados.`);
}
