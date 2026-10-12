import { CONFIRMACAO_DEFAULT_TEXT, confirmacaoTextError, hasNumberedOptions } from "@/lib/confirmacao-chat-rules";
import type { createClient } from "@/lib/supabase/server";

// Mensagem de confirmação de agendamento, por empresa (Configurações → Conversas → Respostas automáticas). Fica no texto do passo da máquina "Confirmação 24h antes"
// (automations.steps[0].text, a MESMA que a tela de Máquinas edita): uma só fonte da verdade, sem tabela nem migration nova. A empresa vem da sessão (quem chama), nunca do formulário.
export type SaveConfirmacaoResult = { ok: boolean; message: string };

export async function saveConfirmacaoMessage(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, input: { text: string; restore: boolean }): Promise<SaveConfirmacaoResult> {
  const { data: automation } = await supabase.from("automations").select("id, steps").eq("client_id", clientId).eq("kind", "confirmacao").order("created_at").limit(1).maybeSingle();
  if (!automation) return { ok: false, message: "Não encontrei a máquina de confirmação desta empresa." };
  const text = input.restore ? CONFIRMACAO_DEFAULT_TEXT : input.text.trim();
  const problem = input.restore ? null : confirmacaoTextError(text);
  if (problem) return { ok: false, message: problem };
  const prevStep = (automation.steps as Record<string, unknown>[] | null)?.[0] ?? {};
  // .select("id"): a regra de acesso do banco (permissão de Máquinas) faz o update atingir 0 linhas SEM erro; sem isso a tela diria "salva" sem ter salvo.
  const { data: saved, error } = await supabase.from("automations").update({ steps: [{ ...prevStep, text }] }).eq("id", automation.id).eq("client_id", clientId).select("id");
  if (error) return { ok: false, message: "Não foi possível salvar a mensagem." };
  if (!saved?.length) return { ok: false, message: "Não foi possível salvar: o seu perfil não tem permissão para alterar as máquinas desta empresa." };
  if (input.restore) return { ok: true, message: "Texto padrão restaurado." };
  return { ok: true, message: hasNumberedOptions(text) ? "Mensagem salva." : "Mensagem salva. Atenção: sem as opções 1, 2 e 3 no texto, o cliente só poderá responder por texto (por exemplo, “Confirmo”)." };
}
