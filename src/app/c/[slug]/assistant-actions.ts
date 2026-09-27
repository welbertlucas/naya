"use server";

import { runCommand } from "@/lib/assistant";
import { createClient } from "@/lib/supabase/server";

export type AssistantState = { command: string; answer: string; actions: string[]; link?: { href: string; label: string }; at: string } | null;

// Pedido da barra "Peça para a Naya".
export async function askAssistant(_prev: AssistantState, form: FormData): Promise<AssistantState> {
  const command = String(form.get("command") ?? "").trim().slice(0, 300);
  if (!command) return null;
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", String(form.get("slug") ?? "")).maybeSingle();
  if (!client) return { command, answer: "Empresa não encontrada.", actions: [], at: new Date().toISOString() };
  const r = await runCommand(client, command);
  return { command, ...r, at: new Date().toISOString() };
}
