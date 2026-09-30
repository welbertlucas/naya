// Cabeçalhos das planilhas (CSV): usados tanto para montar o arquivo (src/app/c/[slug]/exportar/route.ts)
// quanto para mostrar, antes de baixar, quais dados vêm na planilha (src/components/export-button.tsx).
export const EXPORT_COLUMNS = {
  contatos: ["Nome", "Telefone", "E-mail", "Origem", "Canal", "Etiquetas", "Temperatura", "Etapa", "Visitas", "Última atividade", "Aniversário", "Bairro", "Cidade", "Nota NPS", "Recebe mensagens", "Chegou em"],
  conversas: ["Protocolo", "Contato", "Telefone", "Canal", "Situação", "Passou para a equipe", "Motivo do encerramento", "Encerrada por", "Início", "Última mensagem", "Encerrada em", "Resumo"],
  agendamentos: ["Data e hora", "Contato", "Telefone", "Serviço", "Profissional", "Situação", "Marcado por"],
  satisfacao: ["Data", "Contato", "Telefone", "Nota", "Categoria", "Comentário", "Profissional", "Canal", "Respondido em", "Resposta da empresa"],
} as const;
export type ExportType = keyof typeof EXPORT_COLUMNS;

// Importação de contatos (planilha): título de cada coluna do modelo, se é obrigatória e um exemplo.
// A leitura da planilha enviada casa o título de cada coluna com a mesma normalização (sem acento, minúsculo).
export const normKey = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
export const CONTACT_IMPORT_COLUMNS = [
  { label: "Nome", required: true, example: "Maria Silva", hint: "" },
  { label: "Telefone", required: false, example: "11 98765-4321", hint: "DDD + número, com ou sem o 9" },
  { label: "E-mail", required: false, example: "maria@email.com", hint: "" },
  { label: "CPF", required: false, example: "123.456.789-00", hint: "só quem já pede CPF no cadastro" },
  { label: "Aniversário", required: false, example: "20/05/1990", hint: "DD/MM/AAAA" },
  { label: "Cidade", required: false, example: "São Paulo", hint: "" },
  { label: "Bairro", required: false, example: "Pinheiros", hint: "" },
  { label: "Etiquetas", required: false, example: "vip, aniversariante", hint: "separadas por vírgula" },
] as const;

// Planilhas de Relatórios (src/app/c/[slug]/relatorios/exportar/route.ts): título, colunas e o "r" do endereço.
export const REPORT_SHEETS = [
  { key: "mensal", title: "Mês a mês", columns: ["Mês", "Conversas", "Novos contatos", "Agendamentos", "Compareceram"] },
  { key: "canais", title: "Por canal", columns: ["Canal", "Conversas", "Só pela IA", "Transferidas", "Novos contatos"] },
  { key: "profissionais", title: "Por profissional", columns: ["Profissional", "Horários", "Compareceram", "Faltas", "Cancelados", "% faltas", "Nota média", "Respostas"] },
  { key: "servicos", title: "Por serviço", columns: ["Serviço", "Horários", "Atendimentos", "Faltas"] },
  { key: "anuncios", title: "Anúncios", columns: ["Anúncio", "Contatos", "Agendamentos"] },
  { key: "contatos", title: "Quem mais veio", columns: ["Contato", "Visitas", "Faltas"] },
] as const;
