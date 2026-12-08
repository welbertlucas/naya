"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chat } from "@/lib/ai";
import { MEETING_MINUTES_TEMPLATE } from "@/lib/meeting-minutes";
import { budgetNotice } from "@/lib/ai-budget";
import { aiRuntime } from "@/lib/reply-data";
import { createClient } from "@/lib/supabase/server";

// Ações das atas de reunião: independentes dos relatórios. Criar, editar (com registro de quem e quando) e excluir.

async function context(slug: string) {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", slug).maybeSingle();
  if (!client) throw new Error("Empresa não encontrada ou sem acesso");
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "relatorios" });
  return { supabase, client, allowed: allowed === true };
}
const str = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

export async function createAta(form: FormData) {
  const slug = str(form, "slug");
  const { supabase, client, allowed } = await context(slug);
  if (!allowed) redirect(`/c/${slug}/relatorios/atas?aviso=${encodeURIComponent("O seu perfil não pode criar atas.")}`);
  const title = str(form, "titulo").slice(0, 120) || "Ata de reunião";
  const content = str(form, "conteudo").slice(0, 6000);
  if (!content) redirect(`/c/${slug}/relatorios/atas?aviso=${encodeURIComponent("Escreva a ata antes de salvar.")}`);
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const { data, error } = await supabase.from("meeting_minutes").insert({
    client_id: client.id, title, content, created_by_name: (me as string | null) ?? "Equipe",
  }).select("id").single();
  if (error || !data) redirect(`/c/${slug}/relatorios/atas?aviso=${encodeURIComponent("Não foi possível criar a ata.")}`);
  revalidatePath(`/c/${slug}/relatorios/atas`);
  redirect(`/c/${slug}/relatorios/atas/${data.id}`);
}

// Salva a edição direto da tela da ata (sem sair dela); guarda quem editou e quando.
export async function updateAta(slug: string, id: string, title: string, content: string): Promise<{ ok: boolean; message: string }> {
  const { supabase, client, allowed } = await context(slug);
  if (!allowed) return { ok: false, message: "O seu perfil não pode editar atas." };
  const cleanTitle = title.trim().slice(0, 120) || "Ata de reunião";
  const cleanContent = content.trim().slice(0, 6000);
  if (!cleanContent) return { ok: false, message: "A ata não pode ficar vazia." };
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const { data, error } = await supabase.from("meeting_minutes")
    .update({ title: cleanTitle, content: cleanContent, updated_by_name: (me as string | null) ?? "Equipe", updated_at: new Date().toISOString() })
    .eq("id", id).eq("client_id", client.id).select("id");
  if (error || !data?.length) return { ok: false, message: "Não foi possível salvar." };
  revalidatePath(`/c/${slug}/relatorios/atas`, "layout");
  return { ok: true, message: "Salvo" };
}

export async function deleteAta(form: FormData) {
  const slug = str(form, "slug");
  const { supabase, client } = await context(slug);
  const { data } = await supabase.from("meeting_minutes").delete().eq("id", str(form, "id")).eq("client_id", client.id).select("title");
  revalidatePath(`/c/${slug}/relatorios/atas`);
  const message = data?.length ? `Ata “${data[0].title}” excluída.` : "Só quem criou a ata ou o dono do negócio pode excluir.";
  redirect(`/c/${slug}/relatorios/atas?aviso=${encodeURIComponent(message)}`);
}

// A IA conectada da empresa organiza anotações soltas da reunião dentro do modelo de ata (não inventa números
// nem decisões: só arruma o que já foi escrito).
export async function generateMeetingMinutes(slug: string, notes: string): Promise<{ text?: string; error?: string }> {
  const { client, allowed } = await context(slug);
  if (!allowed) return { error: "O seu perfil não pode criar ou editar atas." };
  if (!notes.trim()) return { error: "Escreva ao menos os pontos da reunião antes de pedir à IA." };
  const ai = await aiRuntime(client.id);
  if (!ai.chain.length) return { error: "Nenhuma IA conectada ainda. Ligue uma em Configurações › IA." };
  if (!ai.underBudget) return { error: budgetNotice(ai.blocked, "O teto de gasto diário de IA já foi atingido hoje. Tente de novo amanhã ou aumente o limite em Configurações › IA.") };
  const instructions = "Você organiza anotações soltas de uma reunião de uma empresa de serviços numa ata, em português do Brasil, seguindo exatamente este modelo " +
    "(preencha os campos que der para deduzir das anotações; deixe em branco o que não foi dito; nunca invente números, nomes, decisões ou prazos que não estejam nas anotações):\n\n" +
    MEETING_MINUTES_TEMPLATE + "\n\nDevolva só a ata preenchida, no mesmo formato do modelo, sem comentários antes ou depois.";
  const res = await chat({ clientId: client.id, chain: ai.chain, task: "report", instructions, messages: [{ role: "user", content: notes.slice(0, 6000) }] });
  return res.ok ? { text: res.text.slice(0, 6000) } : { error: res.error };
}
