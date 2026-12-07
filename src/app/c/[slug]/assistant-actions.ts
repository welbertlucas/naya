"use server";

import { runCommand } from "@/lib/assistant";
import { applyAction, type PendingAction, runAssistantAI } from "@/lib/assistant-ai";
import { budgetNotice } from "@/lib/ai-budget";
import { aiRuntime } from "@/lib/reply-data";
import { MODULE_OFF_MESSAGE } from "@/lib/module-access";
import { moduleBlockedPerms, permBlockedByModule } from "@/lib/module-access-data";
import { createClient } from "@/lib/supabase/server";
import { myPerms } from "@/lib/data";

export type AssistantState = {
  command: string; answer: string; actions: string[]; link?: { href: string; label: string }; at: string;
  by?: string | null; // "ChatGPT (OpenAI)" quando a IA respondeu; vazio = dados do sistema, sem IA
  pending?: PendingAction[];
} | null;

// Pedido da barra "Peça para a Naya": primeiro por palavras (sem custo); se não entender e a IA estiver ligada
// para a barra (Configurações → IA), a IA responde consultando o sistema.
export async function askAssistant(_prev: AssistantState, form: FormData): Promise<AssistantState> {
  const command = String(form.get("command") ?? "").trim().slice(0, 300);
  if (!command) return null;
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", String(form.get("slug") ?? "")).maybeSingle();
  const at = new Date().toISOString();
  if (!client) return { command, answer: "Empresa não encontrada.", actions: [], at };
  // F58: cada pedido só é atendido com a permissão da área, com as permissões de quem pediu (myPerms já tira as dos módulos desligados).
  const [blocked, perms] = await Promise.all([moduleBlockedPerms(client.id, "assistente"), myPerms(client.id)]);
  const r = await runCommand(client, command, blocked, perms);
  if (r.understood !== false) return { command, ...r, at };

  const ai = await aiRuntime(client.id);
  if (!ai.assistantAI || !ai.chain.length) return { command, ...r, at };
  if (!ai.underBudget) return { command, ...r, answer: `${r.answer}\n\n(${budgetNotice(ai.blocked, "A IA não foi usada: o teto de gasto de hoje foi atingido.")})`, at };
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const res = await runAssistantAI({ supabase, client }, command, ai.chain, (me as string | null) ?? null, blocked, perms);
  return { command, answer: res.answer, actions: [], pending: res.pending, by: res.by, at };
}

// Botão "Confirmar" de uma ação preparada pela IA. Tudo é conferido de novo, com as permissões de quem clicou.
export async function confirmAssistantAction(slug: string, action: PendingAction): Promise<{ ok: boolean; message: string }> {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, slug, name").eq("slug", slug).maybeSingle();
  if (!client) return { ok: false, message: "Empresa não encontrada." };
  // Agendar e desmarcar são da Agenda: com o módulo desligado, nada é executado (nem uma ação preparada antes do desligamento).
  if (await permBlockedByModule(client.id, "agenda", "assistente:confirmar")) return { ok: false, message: MODULE_OFF_MESSAGE };
  return applyAction({ supabase, client }, action);
}
