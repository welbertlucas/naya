// Regras puras da tela /automacoes: nenhuma dependência de servidor, pra poder testar sem banco nem sessão —
// mesmo padrão já usado para isConfirm/isDecline/readXAsk em outros fluxos deste projeto.

// falta_deteccao é informativa e sempre ativa: a action nunca aceita alteração dela, mesmo com o id certo.
export const LOCKED_KIND = "falta_deteccao";

// null = pode salvar; string = motivo da recusa, pra mostrar como aviso.
export function automationTextError(kind: string, text: string): string | null {
  if (kind === LOCKED_KIND) return "A detecção de falta não manda mensagem: não há texto para editar.";
  if (!text.trim()) return "Escreva o texto da mensagem.";
  if (kind === "nps" && !text.includes("{link}")) return "A mensagem do NPS precisa conter {link} — é o link da pesquisa que o cliente recebe. Nada foi salvo.";
  return null;
}

export function automationToggleError(kind: string): string | null {
  if (kind === LOCKED_KIND) return "A detecção de falta é sempre ativa e não pode ser desligada.";
  return null;
}
