"use server";

import { runCommand } from "@/lib/assistant";
import { type PendingAction, runAssistantAI } from "@/lib/assistant-ai";
import { aiRuntime } from "@/lib/reply-data";
import { createClient } from "@/lib/supabase/server";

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
  const r = await runCommand(client, command);
  if (r.understood !== false) return { command, ...r, at };

  const ai = await aiRuntime(client.id);
  if (!ai.assistantAI || !ai.chain.length) return { command, ...r, at };
  if (!ai.underBudget) return { command, ...r, answer: `${r.answer}\n\n(A IA não foi usada: o teto de gasto de hoje foi atingido.)`, at };
  const { data: me } = await supabase.rpc("my_name", { target: client.id });
  const res = await runAssistantAI({ supabase, client }, command, ai.chain, (me as string | null) ?? null);
  return { command, answer: res.answer, actions: [], pending: res.pending, by: res.by, at };
}

// Botão "Confirmar" de uma ação preparada pela IA. Tudo é conferido de novo aqui, com as permissões de quem clicou.
export async function confirmAssistantAction(slug: string, action: PendingAction): Promise<{ ok: boolean; message: string }> {
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return { ok: false, message: "Empresa não encontrada." };
  if (action.kind === "agendar") {
    const starts = Date.parse(action.startsAt);
    if (!Number.isFinite(starts) || starts < Date.now()) return { ok: false, message: "Esse horário já passou." };
    const minutes = Math.max(5, Math.min(480, Math.round(Number(action.durationMin) || 60)));
    const [{ data: contact }, { data: offer }, { data: pro }] = await Promise.all([
      supabase.from("contacts").select("id").eq("client_id", client.id).eq("id", action.contactId).maybeSingle(),
      action.offeringId ? supabase.from("offerings").select("id").eq("client_id", client.id).eq("id", action.offeringId).maybeSingle() : Promise.resolve({ data: { id: null } }),
      action.professionalId ? supabase.from("professionals").select("id").eq("client_id", client.id).eq("id", action.professionalId).maybeSingle() : Promise.resolve({ data: { id: null } }),
    ]);
    if (!contact || !offer || !pro) return { ok: false, message: "Contato, serviço ou profissional não encontrado nesta empresa." };
    const { error } = await supabase.from("appointments").insert({
      client_id: client.id, contact_id: action.contactId, professional_id: action.professionalId, offering_id: action.offeringId,
      starts_at: new Date(starts).toISOString(), ends_at: new Date(starts + minutes * 60000).toISOString(), source: "equipe",
    });
    if (error) return { ok: false, message: error.code === "23P01" || error.message.includes("exclusion") ? "Esse horário já está ocupado." : "Não consegui agendar (seu perfil pode não ter acesso à agenda)." };
    return { ok: true, message: `Feito: ${action.label.replace(/^Agendar/, "agendado")}.` };
  }
  const { data: appt } = await supabase.from("appointments").select("id").eq("client_id", client.id).eq("id", action.appointmentId).maybeSingle();
  if (!appt) return { ok: false, message: "Horário não encontrado." };
  const { error } = await supabase.rpc("change_appointment", { target: appt.id, new_status: "cancelado", reason: "Desmarcado pelo Peça para a Naya (IA)" });
  return error ? { ok: false, message: "Não consegui desmarcar (seu perfil pode não ter acesso à agenda)." } : { ok: true, message: `Feito: ${action.label.replace(/^Desmarcar/, "desmarcado")}.` };
}
