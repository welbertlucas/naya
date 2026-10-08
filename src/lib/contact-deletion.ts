// F08: exclusão de contato (LGPD). O banco faz a parte do Postgres numa transação só (função delete_contact: valida empresa e a permissão
// excluir_contatos, apaga o que é do contato, preserva as conversas e grava a auditoria). Aqui fica o que o banco não alcança: remover do
// Storage a foto do contato, DEPOIS do commit, e anotar o resultado na auditoria. A conversa e a mídia dela nunca são tocadas.

export const CONTACT_PHOTO_BUCKET = "fotos-contatos";

type DbError = { code?: string; message: string } | null;

export type ContactDeletionDeps = {
  /** Chama delete_contact com a sessão de quem pediu (as regras de acesso do banco decidem). */
  rpc: (contactId: string) => Promise<{ data: unknown; error: DbError }>;
  /** Remove arquivos do bucket das fotos de contato (service_role, só no servidor). */
  removeFiles: (paths: string[]) => Promise<{ error: DbError }>;
  /** Grava o resultado final na linha de auditoria (service_role). Sem dado pessoal: só contagens. */
  saveResult: (logId: string, result: Record<string, number>) => Promise<void>;
};

export type ContactDeletionResult =
  | { ok: true; notice: string; pendingFiles: number }
  | { ok: false; message: string };

type RpcOut = { log_id?: unknown; storage_paths?: unknown; result?: unknown };

const FAIL = "Não foi possível excluir o contato. Nada foi apagado.";

export async function deleteContactAndFiles(deps: ContactDeletionDeps, clientId: string, contactId: string): Promise<ContactDeletionResult> {
  const { data, error } = await deps.rpc(contactId);
  if (error) {
    if (error.code === "42501") return { ok: false, message: "Você não tem permissão para excluir este contato." };
    if (error.code === "P0001") return { ok: false, message: error.message }; // textos nossos, já em português ("exclua a partir do cadastro ativo")
    return { ok: false, message: FAIL };
  }
  const out = (data ?? {}) as RpcOut;
  const logId = typeof out.log_id === "string" ? out.log_id : null;
  const result = out.result && typeof out.result === "object" ? (out.result as Record<string, number>) : {};
  // Só entram arquivos da pasta da própria empresa; o resto é ignorado, nunca removido.
  const paths = (Array.isArray(out.storage_paths) ? out.storage_paths : []).filter((p): p is string => typeof p === "string" && p.startsWith(`${clientId}/`));

  let removed = 0;
  if (paths.length) {
    const r = await deps.removeFiles(paths).catch((e): { error: DbError } => ({ error: { message: e instanceof Error ? e.message : String(e) } }));
    if (!r.error) removed = paths.length;
  }
  const pending = paths.length - removed;
  if (logId) await deps.saveResult(logId, { ...result, arquivos_removidos: removed, arquivos_pendentes: pending }).catch(() => undefined);

  return {
    ok: true,
    pendingFiles: pending,
    notice: pending > 0
      ? "Contato excluído. A foto não pôde ser removida agora e ficou registrada para nova tentativa. As conversas continuam no histórico."
      : "Contato excluído. As conversas continuam no histórico como “Contato excluído”.",
  };
}
