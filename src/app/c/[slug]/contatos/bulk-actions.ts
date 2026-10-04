"use server";

import { revalidatePath } from "next/cache";
import { resolveSelectionIds, type ContactSelection } from "@/lib/contact-filter";
import { normalizeTag } from "@/lib/tag-rules";
import { createClient } from "@/lib/supabase/server";

// Ações em lote da lista de Contatos. Só etiquetas: o resto (mensagem em massa, campanha, apagar em lote) fica de fora de propósito.
// A seleção vem da tela ("estes ids" ou "todos do filtro, menos estes") e é resolvida AQUI, dentro da empresa e com as regras de acesso de quem pede.
export type BulkResult = { ok: boolean; message: string };

export async function bulkTag(slug: string, selection: ContactSelection, tag: string, remove: boolean): Promise<BulkResult> {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return { ok: false, message: "Empresa não encontrada ou sem acesso." };
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "clientes" });
  if (allowed !== true) return { ok: false, message: "O seu perfil não permite mexer nos contatos." };
  const name = normalizeTag(String(tag ?? ""));
  if (!name) return { ok: false, message: "Escolha a etiqueta." };
  const ids = await resolveSelectionIds(supabase, client.id, selection);
  if (!ids.length) return { ok: false, message: "Nenhum contato selecionado." };
  let changed = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const { data, error } = await supabase.rpc("contacts_tag_apply", { target: client.id, tag_name: name, contact_ids: ids.slice(i, i + 500), remove });
    if (error) return { ok: false, message: `${error.message}${changed ? ` (${changed} contatos já tinham sido alterados)` : ""}` };
    changed += Number(data ?? 0);
  }
  revalidatePath(`/c/${slug}`, "layout");
  const same = ids.length - changed;
  const who = `${changed} ${changed === 1 ? "contato" : "contatos"}`;
  return { ok: true, message: remove ? `Etiqueta “${name}” retirada de ${who}${same > 0 ? ` (${same} não tinham essa etiqueta)` : ""}.` : `Etiqueta “${name}” adicionada a ${who}${same > 0 ? ` (${same} já tinham)` : ""}.` };
}
