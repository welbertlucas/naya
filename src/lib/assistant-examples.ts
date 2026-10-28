// Sugestões da barra "Peça para a Naya" (topo de todas as telas). A Agenda é um módulo à parte: as sugestões de base não falam de horário nem de agendamento;
// as de agenda só entram quando a empresa usa a Agenda (módulo liberado e já com agendamentos). Cada sugestão foi pensada para uma coisa que o assistente de fato faz
// (tests/unit/assistente-sugestoes.test.ts confere que cada uma cai na intenção certa).
export const BASE_EXAMPLES = [
  "Quem está esperando resposta?",
  "Aniversariantes da semana",
  "Resumo da semana",
  "Resumo do mês",
  "Qual o horário de funcionamento?",
  "Abrir o Radar",
  "Gerar relatório de marketing",
] as const;

export const AGENDA_EXAMPLES = [
  "Agenda de hoje",
  "Quem está livre amanhã às 14h?",
  "Quem faltou esta semana?",
  "Agende a Carla terça às 15h com a Ana",
] as const;

// Na barra, as de base vêm primeiro; as de agenda, quando existem, depois.
export const assistantExamples = (agendaOn: boolean): string[] => [...BASE_EXAMPLES, ...(agendaOn ? AGENDA_EXAMPLES : [])];

// Texto fantasma do campo (no computador, ao lado do relógio).
export const assistantPlaceholder = (agendaOn: boolean) => `Peça para a Naya: “${agendaOn ? "agende a Carla terça às 15h com a Ana" : "quem está esperando resposta?"}”`;

// Frase de ajuda dentro do painel, antes das sugestões.
export const assistantHelp = (agendaOn: boolean) =>
  `Peça como falaria com um colega: ${agendaOn ? "agendar, desmarcar, ver a agenda e quem está livre, " : ""}resumo, quem espera resposta, aniversariantes, buscar um contato, perguntar o que a Naya sabe do negócio, ${agendaOn ? "faltas, " : ""}abrir um menu ou gerar relatório.`;
