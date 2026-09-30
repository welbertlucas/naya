"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chat } from "@/lib/ai";
import { MEETING_MINUTES_TEMPLATE } from "@/lib/meeting-minutes";
import { cleanSlides, mergeEditable, orderSlides, type Slide } from "@/lib/report-builder";
import { createReport } from "@/lib/report-store";
import { aiRuntime } from "@/lib/reply-data";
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
  const obs = str(form, "obs")?.slice(0, 4000);
  if (!obs) redirect(`/c/${slug}/relatorios?aviso=${encodeURIComponent("Preencha a ata da reunião antes de gerar o relatório.")}`);
  const { id } = await createReport(client, {
    modelo: str(form, "modelo"), secoes: str(form, "secoes"), periodo: str(form, "periodo"), de: str(form, "de"), ate: str(form, "ate"),
    titulo: str(form, "titulo")?.slice(0, 120), obs,
  });
  revalidatePath(`/c/${slug}/relatorios`);
  redirect(`/c/${slug}/relatorios/r/${id}${form.get("destino") === "apresentacao" ? "/apresentacao" : ""}`);
}

// A IA conectada da empresa organiza anotações soltas da reunião dentro do modelo de ata (não inventa números
// nem decisões: só arruma o que já foi escrito).
export async function generateMeetingMinutes(slug: string, notes: string): Promise<{ text?: string; error?: string }> {
  const { client, allowed } = await context(slug);
  if (!allowed) return { error: "O seu perfil não pode gerar relatórios." };
  if (!notes.trim()) return { error: "Escreva ao menos os pontos da reunião antes de pedir à IA." };
  const ai = await aiRuntime(client.id);
  if (!ai.chain.length) return { error: "Nenhuma IA conectada ainda. Ligue uma em Configurações → IA." };
  if (!ai.underBudget) return { error: "O teto de gasto diário de IA já foi atingido hoje. Tente de novo amanhã ou aumente o limite em Configurações → IA." };
  const instructions = "Você organiza anotações soltas de uma reunião de uma empresa de serviços numa ata, em português do Brasil, seguindo exatamente este modelo " +
    "(preencha os campos que der para deduzir das anotações; deixe em branco o que não foi dito; nunca invente números, nomes, decisões ou prazos que não estejam nas anotações):\n\n" +
    MEETING_MINUTES_TEMPLATE + "\n\nDevolva só a ata preenchida, no mesmo formato do modelo, sem comentários antes ou depois.";
  const res = await chat({ clientId: client.id, chain: ai.chain, task: "report", instructions, messages: [{ role: "user", content: notes.slice(0, 4000) }] });
  return res.ok ? { text: res.text.slice(0, 4000) } : { error: res.error };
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
