// Cabeçalhos das planilhas (CSV): usados tanto para montar o arquivo (src/app/c/[slug]/exportar/route.ts)
// quanto para mostrar, antes de baixar, quais dados vêm na planilha (src/components/export-button.tsx).
export const EXPORT_COLUMNS = {
  contatos: ["Nome", "Telefone", "E-mail", "Origem", "Canal", "Etiquetas", "Temperatura", "Etapa", "Visitas", "Última atividade", "Aniversário", "Bairro", "Cidade", "Nota NPS", "Recebe mensagens", "Chegou em"],
  conversas: ["Protocolo", "Contato", "Telefone", "Canal", "Situação", "Passou para a equipe", "Motivo do encerramento", "Encerrada por", "Início", "Última mensagem", "Encerrada em", "Resumo"],
  agendamentos: ["Data e hora", "Contato", "Telefone", "Serviço", "Profissional", "Situação", "Marcado por"],
  satisfacao: ["Data", "Contato", "Telefone", "Nota", "Categoria", "Comentário", "Profissional", "Canal", "Respondido em", "Resposta da empresa"],
} as const;
export type ExportType = keyof typeof EXPORT_COLUMNS;
