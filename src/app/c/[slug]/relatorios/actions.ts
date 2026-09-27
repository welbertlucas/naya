"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cleanSlides, mergeEditable, orderSlides, type Slide } from "@/lib/report-builder";
import { createReport } from "@/lib/report-store";
import { createClient } from "@/lib/supabase/server";

// Ações dos relatórios: gerar (fica no histórico), salvar os slides editados e excluir.

async function context(slug: string) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Cliente não encontrado ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "relatorios" });
  return { supabase, client, allowed: allowed === true };
}
const str = (form: FormData, key: string) => String(form.get(key) ?? "").trim() || undefined;

export async function generateReport(form: FormData) {
  const slug = str(form, "slug") ?? "";
  const { client, allowed } = await context(slug);
  if (!allowed) redirect(`/c/${slug}/relatorios?aviso=${encodeURIComponent("O seu perfil não pode gerar relatórios.")}`);
  const { id } = await createReport(client, {
    modelo: str(form, "modelo"), secoes: str(form, "secoes"), periodo: str(form, "periodo"), de: str(form, "de"), ate: str(form, "ate"),
    titulo: str(form, "titulo")?.slice(0, 120), obs: str(form, "obs")?.slice(0, 1500),
  });
  revalidatePath(`/c/${slug}/relatorios`);
  redirect(`/c/${slug}/relatorios/r/${id}${form.get("destino") === "apresentacao" ? "/apresentacao" : ""}`);
}

export async function saveSlides(slug: string, id: string, slides: unknown): Promise<{ ok: boolean; message: string }> {
  const { supabase, client, allowed } = await context(slug);
  if (!allowed) return { ok: false, message: "O seu perfil não pode editar relatórios." };
  const clean = cleanSlides(slides);
  if (!clean) return { ok: false, message: "Os slides chegaram com um formato inválido. Recarregue a página e tente de novo." };
  if (JSON.stringify(clean).length > 800_000) return { ok: false, message: "A apresentação ficou grande demais. Tire alguns slides." };
  // Só a capa e os próximos passos podem mudar pelo sistema; o resto continua como foi gerado.
  const { data: stored } = await supabase.from("reports").select("slides").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!stored) return { ok: false, message: "Relatório não encontrado." };
  const merged = orderSlides(mergeEditable(stored.slides as Slide[], clean));
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const { data, error } = await supabase.from("reports")
    .update({ slides: merged, updated_by_name: (me as string | null) ?? "Equipe", updated_at: new Date().toISOString() })
    .eq("id", id).eq("client_id", client.id).select("id");
  if (error || !data?.length) return { ok: false, message: "Não foi possível salvar." };
  revalidatePath(`/c/${slug}/relatorios`, "layout");
  return { ok: true, message: "Salvo" };
}

export async function deleteReport(form: FormData) {
  const slug = str(form, "slug") ?? "";
  const { supabase, client } = await context(slug);
  const { data } = await supabase.from("reports").delete().eq("id", str(form, "id") ?? "").eq("client_id", client.id).select("title");
  revalidatePath(`/c/${slug}/relatorios`);
  const message = data?.length ? `Relatório “${data[0].title}” excluído.` : "Só quem gerou o relatório ou o dono do negócio pode excluir.";
  redirect(`/c/${slug}/relatorios?aviso=${encodeURIComponent(message)}`);
}
