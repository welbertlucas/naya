// Marca/desmarca uma conversa como não lida (conversations.unread_at). Usa a sessão de quem está logado: a regra de
// acesso do banco decide. Atualizar zero linhas (sem permissão, outra empresa, id inexistente) é falha, não sucesso.
type Db = {
  from(table: "conversations"): {
    update(v: { unread_at: string | null }): {
      eq(c: string, v: string): { eq(c: string, v: string): { select(cols: string): PromiseLike<{ data: { id: string }[] | null; error: { message: string } | null }> } };
    };
  };
};

export type UnreadResult = { ok: true } | { ok: false; error: string };

export async function setConversationUnread(db: Db, clientId: string, conversationId: string, unread: boolean): Promise<UnreadResult> {
  const { data, error } = await db.from("conversations").update({ unread_at: unread ? new Date().toISOString() : null }).eq("id", conversationId).eq("client_id", clientId).select("id");
  if (error) return { ok: false, error: "Não foi possível atualizar a conversa. Tente de novo." };
  if (!data?.length) return { ok: false, error: "Sem permissão para alterar esta conversa." };
  return { ok: true };
}
