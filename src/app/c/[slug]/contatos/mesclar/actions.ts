"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

const FIELDS = ["name", "phone", "email", "cpf", "birthday", "source", "assigned_to", "temperature", "pipeline_stage", "cep", "street", "street_number", "complement", "neighborhood", "city"];

// Mescla dois contatos (a função do banco confere a permissão, move todas as ligações, confere que nada ficou para trás e registra).
export async function mergeContactsAction(form: FormData) {
  const supabase = await createClient();
  const slug = String(form.get("slug") ?? "");
  const survivor = String(form.get("survivor") ?? ""), dup = String(form.get("dup") ?? "");
  const back = (msg: string): never => redirect(`/c/${slug}/contatos/mesclar?a=${survivor}&b=${dup}&aviso=${encodeURIComponent(msg)}`);
  if (form.get("entendi") !== "on") back("Marque que entendeu que a mescla não pode ser desfeita.");
  const choices: Record<string, string> = {};
  for (const f of FIELDS) if (form.get(`campo_${f}`) === "duplicate") choices[f] = "duplicate";
  const { data, error } = await supabase.rpc("merge_contacts", { survivor, dup, choices });
  if (error || !data) back(error?.message?.includes("sem acesso") ? "O seu perfil não permite mesclar contatos." : (error?.message ?? "Não foi possível mesclar."));
  revalidatePath(`/c/${slug}`, "layout");
  const mode = (data as { modo: string }).modo;
  redirect(`/c/${slug}/contatos/${survivor}?aviso=${encodeURIComponent(mode === "arquivado" ? "Contatos mesclados. O cadastro antigo ficou arquivado para guardar o histórico de questionários." : "Contatos mesclados.")}`);
}
