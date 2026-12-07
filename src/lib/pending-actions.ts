import "server-only";
import type { Ctx } from "@/lib/assistant";
import { applyAction, type PendingAction } from "@/lib/assistant-ai";
import { createAdminClient } from "@/lib/supabase/admin";

// Pedidos de escrita da IA que ainda não foram autorizados por uma pessoa de verdade (achado de segurança
// IA-01 da Security Hardening Review): conteúdo do Cérebro não pode, por si só, virar uma ação executada.
// A IA (hoje, só o MCP — o painel já tinha seu próprio jeito de propor e confirmar) grava o pedido aqui;
// a execução só acontece quando alguém com a permissão do módulo confirma, com a empresa e a permissão
// conferidas de novo na hora da decisão (nunca reaproveitando a checagem de quando o pedido foi criado),
// e sempre com os parâmetros gravados no pedido — nunca reinterpretados a partir de uma instrução nova.
// Quem decidiu (decided_by_user_id) e a transição de status em si (pendente→aprovada/recusada→executada/
// falhou, nenhuma outra) são garantidos pelo gatilho `pending_actions_transition` no banco, não só aqui —
// mesmo que este código mude, o banco recusa uma transição fora dessa ordem e nunca aceita um
// decided_by_user_id vindo de fora (sempre auth.uid() da sessão que fez o UPDATE).

const TTL_MINUTES = 15;

export async function createPendingAction(input: {
  clientId: string; action: PendingAction; requestedByUserId: string | null; requestedByName: string | null;
}): Promise<{ id: string }> {
  const { data, error } = await createAdminClient().from("pending_actions").insert({
    client_id: input.clientId, kind: input.action.kind, label: input.action.label, payload: input.action,
    requested_by: "mcp", requested_by_user_id: input.requestedByUserId, requested_by_name: input.requestedByName,
    expires_at: new Date(Date.now() + TTL_MINUTES * 60000).toISOString(),
  }).select("id").single();
  if (error || !data) throw new Error("Não foi possível registrar o pedido.");
  return { id: data.id };
}

export type PendingActionListItem = { id: string; kind: string; label: string; requested_by_name: string | null; created_at: string };
export async function listPendingActions(supabase: Ctx["supabase"], clientId: string): Promise<PendingActionListItem[]> {
  const { data } = await supabase.from("pending_actions").select("id, kind, label, requested_by_name, created_at")
    .eq("client_id", clientId).eq("status", "pendente").gt("expires_at", new Date().toISOString()).order("created_at");
  return data ?? [];
}

// Confirma ou recusa um pedido, sempre com a sessão de quem decidiu (RLS confere de novo, na hora, a empresa
// e a permissão de agenda — nunca a permissão de quando o pedido foi criado). A reivindicação é atômica: só um
// pedido "pendente" vira "aprovada"/"recusada"; tentar de novo (ou tentar um pedido de outra empresa, expirado,
// já decidido ou já executado) não encontra nenhuma linha para atualizar.
export async function decidePendingAction(
  ctx: Ctx, id: string, decision: "aprovada" | "recusada", decidedByName: string | null,
): Promise<{ ok: boolean; message: string }> {
  const { supabase, client } = ctx;
  const { data: claimed, error } = await supabase.from("pending_actions")
    .update({ status: decision, decided_by_name: decidedByName, decided_at: new Date().toISOString() })
    .eq("id", id).eq("client_id", client.id).eq("status", "pendente").gt("expires_at", new Date().toISOString())
    .select("id, payload").maybeSingle();
  if (error || !claimed) return { ok: false, message: "Esse pedido não está mais disponível (já foi decidido, expirou, ou você não tem mais acesso a ele)." };
  if (decision === "recusada") return { ok: true, message: "Pedido recusado." };

  // F67 (H-07): se applyAction lançar exceção, o pedido não pode ficar preso em "aprovada": vira "falhou" com uma mensagem genérica
  // (o texto da exceção pode trazer detalhe interno e não vai para o banco nem para a tela).
  let result: { ok: boolean; message: string };
  try {
    result = await applyAction(ctx, claimed.payload as PendingAction);
  } catch (e) {
    console.error("pedido da IA: exceção ao executar", claimed.id, e instanceof Error ? e.name : "erro");
    result = { ok: false, message: "Não foi possível executar o pedido. Nada foi alterado por esta tentativa; peça de novo se ainda precisar." };
  }
  await createAdminClient().from("pending_actions")
    .update({ status: result.ok ? "executada" : "falhou", executed_at: new Date().toISOString(), error: result.ok ? null : result.message })
    .eq("id", claimed.id).eq("client_id", client.id);
  return result;
}
