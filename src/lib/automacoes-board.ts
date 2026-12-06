// Quadro de automações ("máquinas") da Naya: as camadas da jornada do cliente e a descrição de cada automação real.
// Sem dependência de servidor, para a tela e os testes usarem. As automações continuam sendo as de sistema
// (cada uma com gatilho próprio no banco e processador próprio no código); aqui só ficam os textos e a organização.

export const BOARD_LAYERS = [
  // Camada só do cartão "Cadastro do e-mail do contato" (não é uma máquina do banco): o primeiro contato, de quem ainda não tem e-mail cadastrado.
  { key: "primeiro", title: "Primeiro atendimento", text: "No primeiro contato, completa o cadastro de quem ainda não tem e-mail." },
  { key: "antes", title: "Antes do atendimento", text: "Confirma e lembra para o cliente não faltar." },
  { key: "durante", title: "Durante a conversa", text: "Cuida da conversa quando o cliente some." },
  { key: "depois", title: "Relacionamento", text: "Detecta faltas, mede a satisfação e mantém o cliente por perto." },
  // Camada própria das máquinas "para um público" (kind email_marketing): só existe no quadro, não no banco.
  { key: "email_marketing", title: "E-mail Marketing", text: "Envia e-mail de tempos em tempos para um público do Radar (lista pronta, filtro salvo ou etiquetas)." },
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
  // Só existe na empresa que tem conector EVO (nasce com ele, desligada). Manda uma mensagem a cada aluno ATIVO que ficou N dias sem passar na catraca (H5 e H6).
  ativos_sem_passagem: {
    layer: "depois", name: "Ativos sem passagem (EVO)",
    description: "Quando um aluno ativo no EVO fica o número de dias que você escolher sem passar na catraca, a Naya manda uma mensagem de WhatsApp. Uma mensagem por ausência: só volta a valer depois que o aluno passar de novo. Ligar a máquina não manda para quem já estava ausente antes.",
    trigger: "Quando um aluno ativo fica N dias sem passar na catraca (leitura diária do EVO)", timing: "Uma por ausência, no horário de funcionamento, até 100 por dia", variables: ["primeiro_nome", "nome", "empresa", "dias"], editable: true,
    channel: "WhatsApp por QR: usa a conversa que o aluno já tem ou abre uma",
  },
  // Só existe na empresa que tem conector EVO (nasce com ele, desligada). Não envia: monta a lista de Cobranças, que sai com a aprovação do dono (G1 e G2).
  cobranca_evo: {
    layer: "depois", name: "Cobrança recusada (EVO)",
    description: "Quando a cobrança de um aluno é recusada no EVO, coloca o aluno na lista de Cobranças. Não envia nada sozinha: a mensagem sai pela tela de Cobranças, depois que você aprova a lista. Desligada, ninguém entra na lista; quem pagou sai da lista do mesmo jeito.",
    trigger: "Quando o EVO tem uma dívida aberta nova (leitura diária)", timing: "Uma vez por dia; só dívidas que vencem a partir do dia em que a máquina foi ligada", variables: [], editable: false,
    channel: "Não envia sozinha: a lista de Cobranças sai com a sua aprovação",
  },
};

// Ordem em que aparecem dentro de cada camada.
// "falta_deteccao" (Detecção de falta) NÃO tem card: é uma regra de sistema sempre ligada, que não envia mensagem e não tem o que configurar. Ela continua rodando para toda empresa
// (AUTOMATION_INFO guarda a descrição dela, e a página /maquinas/<id> segue existindo, só que sem link no quadro).
export const BOARD_ORDER = ["confirmacao", "lembrete", "encerramento", "lead_sem_agendamento", "nps", "cobranca_evo", "ativos_sem_passagem"] as const;
// Só aparecem no quadro quando existem na empresa (dependem de uma integração): sem ela, nem o cartão "ainda não criada".
export const BOARD_OPTIONAL = new Set<string>(["cobranca_evo", "ativos_sem_passagem"]);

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
  whatsapp_gateway: { level: "sim", note: "Envia pelo WhatsApp conectado por QR Code, na conversa que o cliente já tem com a empresa. Não tem a regra de 24h da Meta." },
  instagram: { level: "nao", note: "Ainda não envia mensagens automáticas." },
  simulado: { level: "nao", note: "Canal de teste: não envia de verdade." },
};

// Camada com algo para mostrar no quadro: uma máquina de sistema visível, uma máquina criada pela empresa, ou um cartão especial (o "Cadastro do e-mail do contato", na camada "primeiro").
// Camada sem nada (por exemplo "Antes do atendimento" sem a Agenda) não aparece, para não sobrar só o título e um espaço vazio. A camada de E-mail Marketing fica sempre: é onde
// se começa uma máquina "para um público".
export function layerHasCards(layer: BoardLayer, o: { visibleKinds: readonly string[]; customLayers: readonly string[]; special?: readonly BoardLayer[] }): boolean {
  if (layer === "email_marketing") return true;
  return !!o.special?.includes(layer) || o.customLayers.includes(layer) || o.visibleKinds.some((k) => AUTOMATION_INFO[k]?.layer === layer);
}

// Contador do topo do quadro ("Ligadas, de N máquinas"): máquinas de sistema visíveis, máquinas da empresa, máquinas de e-mail e o cartão "Cadastro do e-mail do contato"
// (que não é uma linha do banco, mas é uma rotina da Naya que liga e desliga como as outras, então conta como máquina).
export function machinesCounter(o: { systemOn: number; systemShown: number; customsOn: number; customsShown: number; emailsOn: number; emailsShown: number; cadastroEmailOn: boolean }): { on: number; total: number } {
  return {
    on: o.systemOn + o.customsOn + o.emailsOn + (o.cadastroEmailOn ? 1 : 0),
    total: o.systemShown + o.customsShown + o.emailsShown + 1,
  };
}
