// Quadro de automações ("máquinas") da Naya: as camadas da jornada do cliente e a descrição de cada automação real.
// Sem dependência de servidor, para a tela e os testes usarem. As automações continuam sendo as de sistema
// (cada uma com gatilho próprio no banco e processador próprio no código); aqui só ficam os textos e a organização.

export const BOARD_LAYERS = [
  { key: "antes", title: "Antes do atendimento", text: "Confirma e lembra para o cliente não faltar." },
  { key: "durante", title: "Durante a conversa", text: "Cuida da conversa quando o cliente some." },
  { key: "depois", title: "Relacionamento", text: "Detecta faltas, mede a satisfação e mantém o cliente por perto." },
  // Camada própria das máquinas "para um público" (kind email_marketing): só existe no quadro, não no banco.
  { key: "email_marketing", title: "E-mail Marketing", text: "Envia e-mail para um público que você escolhe por filtros." },
] as const;
export type BoardLayer = (typeof BOARD_LAYERS)[number]["key"];

export type AutomationInfo = {
  layer: Exclude<BoardLayer, "email_marketing">; name: string; description: string; trigger: string; timing: string; variables: string[];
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
    layer: "antes", name: "Lembrete 1h antes",
    description: "Manda uma mensagem 1h antes do horário marcado, lembrando o cliente — só se o agendamento continuar marcado/confirmado e dentro do horário permitido.",
    trigger: "Quando um agendamento é criado ou remarcado", timing: "1h antes do horário", variables: ["primeiro_nome", "hora", "servico", "profissional"], editable: true,
    channel: "Canal da conversa mais recente do cliente",
  },
  encerramento: {
    layer: "durante", name: "Encerramento por inatividade",
    description: "Avisa o cliente 20 minutos depois da última mensagem sem resposta, e encerra a conversa 15 minutos depois se ele continuar sem responder.",
    trigger: "Quando o cliente para de responder", timing: "20 min depois da última mensagem", variables: ["primeiro_nome"], editable: true,
    channel: "Canal da própria conversa parada",
  },
  lead_sem_agendamento: {
    layer: "durante", name: "Follow-up de contatos sem agendamento",
    description: "Quando a conversa de um contato que ainda não tem agendamento é encerrada, manda uma mensagem em cada dia que você definir (padrão: 1º, 3º e 7º dia). Para sozinha se o contato responder ou agendar.",
    trigger: "Quando a conversa de um contato sem agendamento é encerrada", timing: "Nos dias que você definir (padrão: 1, 3 e 7)", variables: ["primeiro_nome", "nome", "empresa", "assistente"], editable: false,
    channel: "Canal da conversa mais recente do cliente",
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
// "falta_deteccao" (Detecção de falta) NÃO tem card: é uma regra de sistema sempre ligada, que não envia mensagem e não tem o que configurar. Ela continua rodando para toda empresa
// (AUTOMATION_INFO guarda a descrição dela, e a página /maquinas/<id> segue existindo, só que sem link no quadro).
export const BOARD_ORDER = ["confirmacao", "lembrete", "encerramento", "lead_sem_agendamento", "nps"] as const;

// Ainda não existem: aparecem como "em breve" para a pessoa saber o que vem (sem botão de ligar).
// Situações de automation_runs agrupadas para o resumo dos últimos 30 dias.
export function summarizeRuns(rows: { status: string; n: number | string }[]) {
  const n = (...s: string[]) => rows.filter((r) => s.includes(r.status)).reduce((a, r) => a + Number(r.n), 0);
  return { sent: n("enviado"), skipped: n("pulado"), failed: n("falhou"), queued: n("agendado", "processando"), done: n("concluido"),
    // Não são falhas: fora_da_janela = regra do WhatsApp (24h); envio_incerto = não sabemos se saiu, a equipe confere na conversa.
    outsideWindow: n("fora_da_janela"), uncertain: n("envio_incerto") };
}

// O que cada canal faz com uma mensagem mandada pelo sistema (sem o cliente ter escrito agora).
export type ChannelDelivery = { level: "sim" | "parcial" | "nao"; note: string };
export const CHANNEL_DELIVERY: Record<string, ChannelDelivery> = {
  whatsapp: { level: "sim", note: "Envia pela API do WhatsApp. Fora de 24h depois da última mensagem do cliente, a Meta exige um modelo de mensagem aprovado." },
  instagram: { level: "nao", note: "Ainda não envia mensagens automáticas." },
  simulado: { level: "nao", note: "Canal de teste: não envia de verdade." },
};
