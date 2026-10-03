// Quadro de automações ("máquinas") da Naya: as camadas da jornada do cliente e a descrição de cada automação real.
// Sem dependência de servidor, para a tela e os testes usarem. As automações continuam sendo as de sistema
// (cada uma com gatilho próprio no banco e processador próprio no código); aqui só ficam os textos e a organização.

export const BOARD_LAYERS = [
  { key: "antes", n: "01", title: "Antes do atendimento", text: "Confirma e lembra para o cliente não faltar." },
  { key: "durante", n: "02", title: "Durante a conversa", text: "Cuida da conversa quando o cliente some." },
  { key: "depois", n: "03", title: "Depois do atendimento", text: "Detecta faltas e mede a satisfação." },
  { key: "relacionamento", n: "04", title: "Relacionamento", text: "Mantém o cliente por perto ao longo do tempo." },
  // Camada própria das máquinas "para um público" (kind email_marketing): só existe no quadro, não no banco.
  { key: "email_marketing", n: "05", title: "E-mail Marketing", text: "Envia e-mail para um público que você escolhe por filtros." },
  { key: "integracoes", n: "06", title: "Integrações", text: "Reage ao que acontece em outros sistemas." },
] as const;
export type BoardLayer = (typeof BOARD_LAYERS)[number]["key"];

export type AutomationInfo = {
  layer: Exclude<BoardLayer, "email_marketing" | "integracoes" | "relacionamento">; name: string; description: string; trigger: string; timing: string; variables: string[];
  editable: boolean; // tem texto de mensagem para editar
  channel: string; // por qual canal a mensagem sai (a Naya é omnichannel: nunca assume só WhatsApp)
};

export const AUTOMATION_INFO: Record<string, AutomationInfo> = {
  confirmacao: {
    layer: "antes", name: "Confirmação 24h antes",
    description: "Pergunta se o cliente confirma a presença 24h antes do horário. Agendamentos com menos de 24h de antecedência não recebem esta pergunta, só o lembrete.",
    trigger: "Quando um agendamento é criado ou remarcado", timing: "24h antes do horário", variables: ["primeiro_nome", "hora", "servico", "profissional"], editable: true,
    channel: "Canal da conversa mais recente do cliente",
  },
  lembrete: {
    layer: "antes", name: "Lembrete 2h antes",
    description: "Manda uma mensagem 2h antes do horário marcado, lembrando o cliente — só se o agendamento continuar marcado/confirmado e dentro do horário permitido.",
    trigger: "Quando um agendamento é criado ou remarcado", timing: "2h antes do horário", variables: ["primeiro_nome", "hora", "servico", "profissional"], editable: true,
    channel: "Canal da conversa mais recente do cliente",
  },
  encerramento: {
    layer: "durante", name: "Encerramento por inatividade",
    description: "Avisa o cliente 20 minutos depois da última mensagem sem resposta, e encerra a conversa 15 minutos depois se ele continuar sem responder.",
    trigger: "Quando o cliente para de responder", timing: "20 min depois da última mensagem", variables: ["primeiro_nome"], editable: true,
    channel: "Canal da própria conversa parada",
  },
  falta_deteccao: {
    layer: "depois", name: "Detecção de falta",
    description: "Identifica automaticamente quando um cliente falta a um horário marcado e corrige o status. Roda sempre, para toda empresa — não é configurável.",
    trigger: "Quando o horário termina sem comparecimento", timing: "Automático", variables: [], editable: false,
    channel: "Não envia mensagem",
  },
  nps: {
    layer: "depois", name: "Pesquisa de satisfação (NPS)",
    description: "Manda o link da pesquisa 15 minutos depois que a conversa é encerrada (ou depois que o agendamento pendente é resolvido). No máximo uma pesquisa por cliente a cada 30 dias. Cada cliente recebe o próprio link.",
    trigger: "Quando a conversa é encerrada ou o agendamento pendente é resolvido", timing: "15 min depois", variables: ["primeiro_nome", "link"], editable: true,
    channel: "Canal da conversa que foi encerrada",
  },
};

// Ordem em que aparecem dentro de cada camada.
export const BOARD_ORDER = ["confirmacao", "lembrete", "encerramento", "falta_deteccao", "nps"] as const;

// Ainda não existem: aparecem como "em breve" para a pessoa saber o que vem (sem botão de ligar).
export const COMING_SOON: { layer: BoardLayer; name: string; text: string }[] = [
  { layer: "relacionamento", name: "Aniversário", text: "Uma mensagem no dia do aniversário, com um presente para usar no mês." },
  { layer: "relacionamento", name: "Reativação de quem sumiu", text: "Convida para voltar quem não aparece há muito tempo." },
  { layer: "integracoes", name: "Eventos de outros sistemas", text: "Cobrança em atraso, contrato vencendo… quando a Naya Connect estiver ligada ao seu sistema." },
];

// Situações de automation_runs agrupadas para o resumo dos últimos 30 dias.
export function summarizeRuns(rows: { status: string; n: number | string }[]) {
  const n = (...s: string[]) => rows.filter((r) => s.includes(r.status)).reduce((a, r) => a + Number(r.n), 0);
  return { sent: n("enviado"), skipped: n("pulado"), failed: n("falhou"), queued: n("agendado", "processando"), done: n("concluido") };
}

// O que cada canal faz com uma mensagem mandada pelo sistema (sem o cliente ter escrito agora).
export type ChannelDelivery = { level: "sim" | "parcial" | "nao"; note: string };
export const CHANNEL_DELIVERY: Record<string, ChannelDelivery> = {
  telegram: { level: "sim", note: "Envia pelo bot conectado. O cliente precisa ter iniciado a conversa com o bot." },
  whatsapp: { level: "sim", note: "Envia pela API do WhatsApp. Fora de 24h depois da última mensagem do cliente, a Meta exige um modelo de mensagem aprovado." },
  site: { level: "parcial", note: "A mensagem aparece no chat do site quando a pessoa estiver com ele aberto." },
  instagram: { level: "nao", note: "Ainda não envia mensagens automáticas." },
  messenger: { level: "nao", note: "Ainda não envia mensagens automáticas." },
  simulado: { level: "nao", note: "Canal de teste: não envia de verdade." },
};
