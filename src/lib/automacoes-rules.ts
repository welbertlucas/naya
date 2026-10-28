// Regras puras da tela /automacoes: nenhuma dependência de servidor, pra poder testar sem banco nem sessão —
// mesmo padrão já usado para isConfirm/isDecline/readXAsk em outros fluxos deste projeto.

import { confirmacaoTextError } from "@/lib/confirmacao-chat-rules";

// falta_deteccao é informativa e sempre ativa: a action nunca aceita alteração dela, mesmo com o id certo.
export const LOCKED_KIND = "falta_deteccao";

// null = pode salvar; string = motivo da recusa, pra mostrar como aviso.
export function automationTextError(kind: string, text: string): string | null {
  if (kind === LOCKED_KIND) return "A detecção de falta não manda mensagem: não há texto para editar.";
  if (!text.trim()) return "Escreva o texto da mensagem.";
  if (kind === "confirmacao") return confirmacaoTextError(text); // mesma regra da tela de Conversas: variável inexistente e chaves duplas não vão para o cliente
  if (kind === "ativos_sem_passagem") return ausenciaTextError(text);
  return null;
}

// Dados que a mensagem pode usar, com nome amigável e um exemplo (para a prévia). {link} só existe no NPS.
export const AUTOMATION_VARS: Record<string, { label: string; example: string }> = {
  primeiro_nome: { label: "Nome do cliente", example: "Carla" },
  hora: { label: "Hora do atendimento", example: "10:00" },
  servico: { label: "Serviço", example: "Limpeza de pele" },
  profissional: { label: "Profissional", example: "Ana" },
  link: { label: "Link da pesquisa", example: "https://naya.ia/pesquisa/abc123" },
  nome: { label: "Nome completo do cliente", example: "Carla Souza" },
  empresa: { label: "Nome da empresa", example: "Academia Exemplo" },
  dias: { label: "Dias sem passagem", example: "14" },
};

// Ativos sem passagem (EVO): o texto vai a um aluno que nunca escreveu, então só entram as informações que o conector sabe (nome, empresa e dias) e nada de chave solta ou variável que não existe.
const AUSENCIA_VARS = ["primeiro_nome", "nome", "empresa", "dias"];
export function ausenciaTextError(text: string): string | null {
  if (text.trim().length > 1000) return "O texto pode ter até 1000 caracteres.";
  const unknown = [...new Set([...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).filter((k) => !AUSENCIA_VARS.includes(k)))];
  if (unknown.length) return `${unknown.map((k) => `{${k}}`).join(", ")} não existe nesta mensagem. Use os botões “Inserir”.`;
  if (/\{\{|\}\}/.test(text) || (text.match(/\{/g) ?? []).length !== (text.match(/\}/g) ?? []).length) return "Há uma chave solta ou duplicada no texto: cada informação vai entre uma chave de cada lado, como {primeiro_nome}.";
  return null;
}

// A mensagem do NPS precisa do {link} (sem ele o cliente não consegue responder). Em vez de recusar e perder o texto,
// acrescenta o link no final e avisa.
export function ensureNpsLink(kind: string, text: string): { text: string; added: boolean } {
  if (kind !== "nps" || text.includes("{link}")) return { text, added: false };
  return { text: `${text.trimEnd()}\n\n{link}`, added: true };
}

export function automationToggleError(kind: string): string | null {
  if (kind === LOCKED_KIND) return "A detecção de falta é sempre ativa e não pode ser desligada.";
  return null;
}
