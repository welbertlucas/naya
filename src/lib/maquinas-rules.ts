// Regras puras das máquinas criadas pelo usuário (kind = 'personalizada'): limites, gatilhos, validação do formulário
// e decisões do envio. Sem dependência de servidor, para a tela, a action, o motor e os testes usarem o mesmo código.
// Os limites também são garantidos no banco (migration 20261125000001): esta é só a primeira camada, com mensagens claras.

import { plural } from "@/lib/format";

export const MACHINE_LIMITS = {
  maxOn: 20, // máquinas ligadas por empresa
  maxSteps: 3, // passos por máquina
  maxText: 1000, // caracteres por mensagem
  maxName: 80,
  maxDescription: 300,
  maxDelayMinutes: 30 * 24 * 60, // 30 dias
  maxCooldownDays: 365, // intervalo mínimo entre envios da mesma máquina para o mesmo contato
  perContactPerChannelPerDay: 3, // mensagens de máquinas por contato, por canal, por dia (no fuso da empresa)
  whatsappWindowMs: 24 * 60 * 60 * 1000,
} as const;

// Canais das máquinas de chat. O e-mail NÃO é canal de passo aqui: ele é das máquinas de E-mail Marketing (kind próprio).
export const MACHINE_CHANNELS = ["whatsapp"] as const;
export type MachineChannel = (typeof MACHINE_CHANNELS)[number];
export const isMachineChannel = (v: string): v is MachineChannel => (MACHINE_CHANNELS as readonly string[]).includes(v);
// Canais que um PASSO pode usar: os de chat mais o e-mail (que usa um template da empresa, em vez do texto do chat).
export const STEP_CHANNELS = ["whatsapp", "email"] as const;
export type StepChannel = (typeof STEP_CHANNELS)[number];
export const isStepChannel = (v: string): v is StepChannel => (STEP_CHANNELS as readonly string[]).includes(v);
export const isChatChannel = (v: string): v is MachineChannel => isMachineChannel(v);
// F52: tipos de canal (channels.kind) que atendem cada canal de máquina. "whatsapp" = o WhatsApp da empresa, o oficial (API da Meta)
// ou o por QR Code (gateway). O canal gravado na máquina e na fila continua "whatsapp"; a regra de cada um vale na hora do envio.
export const MACHINE_CHANNEL_KINDS: Record<MachineChannel, readonly string[]> = { whatsapp: ["whatsapp", "whatsapp_gateway"] };
export const machineChannelKinds = (ch: string): string[] => (isMachineChannel(ch) ? [...MACHINE_CHANNEL_KINDS[ch]] : [ch]);
// Canal de ensaio do gateway (F44, settings.f44_ensaio): aponta para o gateway local de teste e nunca conta para as máquinas.
export const isEnsaioChannel = (settings: unknown): boolean => !!settings && typeof settings === "object" && !Array.isArray(settings) && (settings as Record<string, unknown>).f44_ensaio === true;

export const MACHINE_LAYERS = ["antes", "durante", "depois", "relacionamento", "integracoes"] as const;
export type MachineLayer = (typeof MACHINE_LAYERS)[number];

// Dados que a mensagem pode usar. Os do atendimento só existem quando o gatilho nasce de um agendamento.
export const MACHINE_VARS: Record<string, { label: string; example: string }> = {
  primeiro_nome: { label: "Nome do cliente", example: "Carla" },
  nome: { label: "Nome completo", example: "Carla Mendes" },
  empresa: { label: "Nome da empresa", example: "Studio Exemplo" },
  assistente: { label: "Nome da atendente virtual", example: "Naya" },
  servico: { label: "Serviço", example: "Limpeza de pele" },
  profissional: { label: "Profissional", example: "Ana" },
  data: { label: "Data do atendimento", example: "03/11" },
  hora: { label: "Hora do atendimento", example: "10:00" },
};
const BASE_VARS = ["primeiro_nome", "nome", "empresa", "assistente"];
const APPOINTMENT_VARS = [...BASE_VARS, "servico", "profissional", "data", "hora"];

export const MACHINE_TRIGGERS = {
  agendamento_criado: { label: "Quando um agendamento é criado", source: "agendamento", vars: APPOINTMENT_VARS, status: ["marcado", "confirmado"] },
  compareceu: { label: "Quando o cliente compareceu", source: "agendamento", vars: APPOINTMENT_VARS, status: ["compareceu"] },
  faltou: { label: "Quando o cliente faltou", source: "agendamento", vars: APPOINTMENT_VARS, status: ["faltou"] },
  cancelou: { label: "Quando o agendamento é cancelado", source: "agendamento", vars: APPOINTMENT_VARS, status: ["cancelado"] },
  conversa_encerrada: { label: "Quando a conversa é encerrada", source: "conversa", vars: BASE_VARS, status: ["encerrada"] },
  // Sem agendamento nem conversa: só as variáveis do contato ({servico}, {data}, {hora} não existem aqui). O banco cria as
  // execuções uma vez por ano, no dia do aniversário (custom_machines_birthdays).
  aniversario: { label: "No aniversário do contato", source: "contato", vars: BASE_VARS, status: [] },
} as const;
export type MachineTrigger = keyof typeof MACHINE_TRIGGERS;
export const isMachineTrigger = (v: string): v is MachineTrigger => v in MACHINE_TRIGGERS;
// Módulo Agenda: quais tarefas dependem dele. Espelha o gatilho automation_runs_module_guard (migration 20261214000005).
// Dependem: tarefa ligada a um agendamento, as máquinas de sistema da Agenda (incluindo o follow-up "sem agendamento", que sem Agenda trataria
// todo contato como sem agendamento) e as personalizadas com gatilho de agendamento. Não dependem: encerramento, NPS de conversa, aniversário.
export const AGENDA_SYSTEM_KINDS: readonly string[] = ["confirmacao", "lembrete", "falta", "falta_deteccao", "lead_sem_agendamento"];
export const MODULE_OFF_RUN_REASON = "modulo_desligado";
export function automationNeedsAgenda(automation: { kind: string; trigger_event?: string | null }, run: { appointment_id: string | null }): boolean {
  if (run.appointment_id) return true;
  if (AGENDA_SYSTEM_KINDS.includes(automation.kind)) return true;
  const ev = automation.trigger_event ?? "";
  return isMachineTrigger(ev) && MACHINE_TRIGGERS[ev].source === "agendamento";
}


// "channels" ausente (máquinas da C.1) = o passo sai por todos os canais da máquina.
// "text" é do chat (WhatsApp); passo só de e-mail usa o template (email_template_id), sem texto.
// "Parar quando": a execução pendente é pulada na hora do envio se o contato respondeu (em QUALQUER canal) ou agendou algo
// depois do evento que iniciou a máquina. Em gatilho de agendamento o "agendamento mudou" já é coberto por triggerStillHolds.
export const STOP_WHEN = {
  respondeu: { label: "O contato responder" },
  agendamento_mudou: { label: "O contato agendar" },
} as const;
export type StopWhen = keyof typeof STOP_WHEN;
export const isStopWhen = (v: string): v is StopWhen => v in STOP_WHEN;

export function machineStopReason(
  stopWhen: readonly string[] | null | undefined, trigger: MachineTrigger,
  signals: { repliedSinceEvent: boolean; appointmentCreatedSinceEvent: boolean },
): string | null {
  const stops = stopWhen ?? [];
  if (stops.includes("respondeu") && signals.repliedSinceEvent) return "O contato respondeu depois do evento: a mensagem ficou desnecessária.";
  // Gatilho de agendamento: o cancelamento já existe em triggerStillHolds (sem duplicar a regra aqui).
  if (stops.includes("agendamento_mudou") && MACHINE_TRIGGERS[trigger].source !== "agendamento" && signals.appointmentCreatedSinceEvent) {
    return "O contato agendou depois do evento: a mensagem ficou desnecessária.";
  }
  return null;
}

export type MachineStep = { delay_minutes: number; text?: string; channels?: StepChannel[]; email_template_id?: string };

const UNIT_MINUTES: Record<string, number> = { minutos: 1, horas: 60, dias: 1440 };
export const DELAY_UNITS = Object.keys(UNIT_MINUTES);

// Atraso para mostrar na tela: 0 = "na hora"; senão a maior unidade exata.
export function delayLabel(minutes: number): string {
  if (minutes <= 0) return "assim que acontecer";
  if (minutes % 1440 === 0) return `${minutes / 1440} ${plural(minutes / 1440, "dia", "dias")} depois`;
  if (minutes % 60 === 0) return `${minutes / 60} ${plural(minutes / 60, "hora", "horas")} depois`;
  return `${minutes} ${plural(minutes, "minuto", "minutos")} depois`;
}
export function splitDelay(minutes: number): { value: number; unit: string } {
  if (minutes > 0 && minutes % 1440 === 0) return { value: minutes / 1440, unit: "dias" };
  if (minutes > 0 && minutes % 60 === 0) return { value: minutes / 60, unit: "horas" };
  return { value: minutes, unit: "minutos" };
}

// Variáveis usadas no texto que o gatilho não oferece (ex.: {hora} numa conversa encerrada).
export function unknownVariables(text: string, trigger: MachineTrigger): string[] {
  const allowed = new Set<string>(MACHINE_TRIGGERS[trigger].vars);
  return [...new Set([...text.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]).filter((k) => !allowed.has(k)))];
}
// Sobrou {variável} sem valor depois de preencher? Nunca sai texto cru para o cliente.
export const hasUnfilledVariable = (rendered: string) => /\{[a-z_]+\}/.test(rendered);

export type MachineInput = {
  name: string; description: string; layer: string; trigger: string;
  channels?: string[]; // canais padrão: valem para o passo que não escolheu os seus
  steps: { text: string; delay: number; unit: string; channels?: string[]; email_template_id?: string }[];
  stop_when?: string[]; cooldown_days?: number | null; // 'cooldown_days' vazio, nulo ou 0 = sem intervalo
};
export type MachineParsed = {
  name: string; description: string | null; layer: MachineLayer; trigger: MachineTrigger; channels: StepChannel[]; steps: (MachineStep & { channels: StepChannel[] })[];
  stop_when: StopWhen[] | null; cooldown_days: number | null;
};

// null em "error" = pode salvar. Devolve o dado já normalizado (canais sem repetição, atraso em minutos).
export function validateMachine(input: MachineInput): { ok: true; value: MachineParsed } | { ok: false; error: string } {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Dê um nome para a máquina." };
  if (name.length > MACHINE_LIMITS.maxName) return { ok: false, error: `O nome pode ter até ${MACHINE_LIMITS.maxName} caracteres.` };
  const description = input.description.trim();
  if (description.length > MACHINE_LIMITS.maxDescription) return { ok: false, error: `A descrição pode ter até ${MACHINE_LIMITS.maxDescription} caracteres.` };
  if (!(MACHINE_LAYERS as readonly string[]).includes(input.layer)) return { ok: false, error: "Escolha a camada da máquina." };
  if (!isMachineTrigger(input.trigger)) return { ok: false, error: "Escolha quando a máquina começa." };
  const stopRaw = [...new Set(input.stop_when ?? [])];
  if (stopRaw.some((v) => !isStopWhen(v))) return { ok: false, error: "Condição de parada inválida." };
  const stop_when = (Object.keys(STOP_WHEN) as StopWhen[]).filter((k) => stopRaw.includes(k));
  const cooldownRaw = input.cooldown_days;
  if (cooldownRaw !== null && cooldownRaw !== undefined && (!Number.isInteger(cooldownRaw) || cooldownRaw < 0 || cooldownRaw > MACHINE_LIMITS.maxCooldownDays)) {
    return { ok: false, error: `O intervalo mínimo entre envios deve ser um número inteiro de 0 a ${MACHINE_LIMITS.maxCooldownDays} dias.` };
  }
  const cooldown_days = cooldownRaw ? cooldownRaw : null;
  const fallback = [...new Set(input.channels ?? [])];
  if (fallback.some((c) => !isStepChannel(c))) return { ok: false, error: "Canal de envio inválido. Use WhatsApp ou E-mail." };
  // Passo "preenchido" = tem texto de chat ou é de e-mail com template. Os em branco (passos 2 e 3 não usados) são ignorados.
  const picks = input.steps.map((s) => [...new Set(s.channels ?? fallback)]);
  const filled = input.steps.map((s, i) => ({ s, picked: picks[i] })).filter(({ s, picked }) => s.text.trim() || (picked.includes("email") && s.email_template_id));
  if (!filled.length) return { ok: false, error: "Preencha o primeiro passo: a mensagem do chat ou o template do e-mail." };
  if (filled.length > MACHINE_LIMITS.maxSteps) return { ok: false, error: `Uma máquina tem no máximo ${MACHINE_LIMITS.maxSteps} passos.` };
  const steps: (MachineStep & { channels: StepChannel[] })[] = [];
  for (const [i, { s, picked }] of filled.entries()) {
    if (picked.some((c) => !isStepChannel(c))) return { ok: false, error: `Passo ${i + 1}: canal de envio inválido. Use WhatsApp ou E-mail.` };
    if (!picked.length) return { ok: false, error: `Passo ${i + 1}: marque por onde a mensagem sai (WhatsApp ou E-mail).` };
    const chat = picked.some(isChatChannel), email = picked.includes("email");
    const text = s.text.trim();
    if (chat) {
      if (!text) return { ok: false, error: `Passo ${i + 1}: escreva a mensagem do chat (WhatsApp).` };
      if (text.length > MACHINE_LIMITS.maxText) return { ok: false, error: `A mensagem do passo ${i + 1} pode ter até ${MACHINE_LIMITS.maxText} caracteres.` };
      const unknown = unknownVariables(text, input.trigger);
      if (unknown.length) return { ok: false, error: `Passo ${i + 1}: ${unknown.map((k) => `{${k}}`).join(", ")} não existe para este gatilho. Use os botões “Inserir”.` };
    }
    const templateId = (s.email_template_id ?? "").trim();
    if (email && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(templateId)) return { ok: false, error: `Passo ${i + 1}: escolha o template do e-mail.` };
    const factor = UNIT_MINUTES[s.unit];
    if (!factor || !Number.isInteger(s.delay) || s.delay < 0) return { ok: false, error: `Passo ${i + 1}: o atraso deve ser um número inteiro (0 ou mais).` };
    const delay_minutes = s.delay * factor;
    if (delay_minutes > MACHINE_LIMITS.maxDelayMinutes) return { ok: false, error: `Passo ${i + 1}: o atraso máximo é de 30 dias.` };
    steps.push({ delay_minutes, ...(chat ? { text } : {}), channels: STEP_CHANNELS.filter((c) => picked.includes(c)), ...(email ? { email_template_id: templateId } : {}) });
  }
  // Canais da máquina = união dos canais dos passos (o motor confere "este canal ainda é da máquina" antes de enviar).
  const channels = STEP_CHANNELS.filter((c) => steps.some((st) => st.channels.includes(c)));
  return { ok: true, value: { name, description: description || null, layer: input.layer as MachineLayer, trigger: input.trigger, channels, steps, stop_when: stop_when.length ? stop_when : null, cooldown_days } };
}

// Modelos prontos de máquina por evento (C.4): ficam no código, sem banco. "Começar deste modelo" abre o formulário de nova máquina
// já preenchido; a pessoa confere, escolhe os canais e salva (a máquina nasce DESLIGADA, como qualquer outra). Todo modelo passa
// por validateMachine (testado), então só usa variáveis que o gatilho oferece.
export type MachineModel = {
  key: string; name: string; description: string; layer: MachineLayer; trigger: MachineTrigger;
  steps: { delay_minutes: number; text: string }[]; stop_when: StopWhen[]; cooldown_days: number | null;
  suggestEmailStep?: { delay_minutes: number }; // M4: sugere um passo de e-mail, opcional (a pessoa o remove se não quiser); só entra quando o e-mail está pronto
};
export const MACHINE_MODELS: MachineModel[] = [
  {
    key: "aniversario", name: "Feliz aniversário", description: "Uma mensagem no dia do aniversário do contato, no chat e, se quiser, por e-mail.",
    layer: "depois", trigger: "aniversario", stop_when: [], cooldown_days: null,
    steps: [{ delay_minutes: 0, text: "Oi, {primeiro_nome}! Todo o time da {empresa} deseja um feliz aniversário. Que seu dia seja ótimo!" }],
    suggestEmailStep: { delay_minutes: 0 },
  },
  {
    key: "pos_atendimento", name: "Cuidado pós-atendimento", description: "No dia seguinte ao atendimento, pergunta como o cliente está.",
    layer: "depois", trigger: "compareceu", stop_when: ["respondeu"], cooldown_days: null,
    steps: [{ delay_minutes: 1440, text: "Oi, {primeiro_nome}! Como você está depois de {servico} com {profissional}? Se tiver qualquer dúvida, é só responder por aqui." }],
  },
  {
    key: "recuperacao_falta", name: "Recuperação de falta", description: "Depois de uma falta, convida o cliente a remarcar.",
    layer: "depois", trigger: "faltou", stop_when: ["respondeu"], cooldown_days: null,
    steps: [{ delay_minutes: 120, text: "Oi, {primeiro_nome}! Sentimos sua falta em {servico} no dia {data}. Quer remarcar? É só responder por aqui." }],
  },
  {
    key: "cancelou_remarcar", name: "Cancelou: oferecer remarcar", description: "Depois de um cancelamento, oferece outro horário.",
    layer: "depois", trigger: "cancelou", stop_when: ["respondeu"], cooldown_days: null,
    steps: [{ delay_minutes: 30, text: "Oi, {primeiro_nome}! Vimos que seu agendamento de {servico} foi cancelado. Quer escolher outro horário? É só responder por aqui." }],
  },
];
export const machineModel = (key: string | undefined) => MACHINE_MODELS.find((m) => m.key === key) ?? null;

// O agendamento/a conversa ainda está como estava quando o gatilho disparou? Reconferido na hora do envio.
export function triggerStillHolds(trigger: MachineTrigger, state: { appointmentStatus?: string | null; appointmentStartsAt?: string | null; conversationStatus?: string | null }, now: Date): string | null {
  const spec = MACHINE_TRIGGERS[trigger];
  if (spec.source === "contato") return null; // nada a reconferir: o dia do aniversário já foi decidido pelo banco ao criar a execução
  if (spec.source === "conversa") return state.conversationStatus === "encerrada" ? null : "A conversa foi reaberta: a mensagem ficou fora de contexto.";
  if (!state.appointmentStatus) return "Agendamento não existe mais.";
  if (!(spec.status as readonly string[]).includes(state.appointmentStatus)) return "O agendamento mudou de situação: a mensagem ficou fora de contexto.";
  // "criado" fala de um horário futuro: depois que o horário passou, não faz mais sentido.
  if (trigger === "agendamento_criado" && state.appointmentStartsAt && new Date(state.appointmentStartsAt).getTime() <= now.getTime()) return "O horário do agendamento já passou.";
  return null;
}

// Teto diário por contato e canal (contando o que já saiu hoje).
export const dailyCapReached = (sentToday: number) => sentToday >= MACHINE_LIMITS.perContactPerChannelPerDay;

// WhatsApp: texto livre só até 24h depois da última mensagem do cliente.
export function whatsappWindowOpen(lastInboundIso: string | null, now: Date): boolean {
  return !!lastInboundIso && now.getTime() - new Date(lastInboundIso).getTime() < MACHINE_LIMITS.whatsappWindowMs;
}

// Texto mostrado ao dono quando a mensagem não sai porque a janela de 24h do WhatsApp fechou (estado fora_da_janela).
export const WINDOW_CLOSED_REASON = "O cliente não escreve no WhatsApp há mais de 24h e a Meta só permite mensagem livre dentro desse prazo. A mensagem não foi enviada. Se ele escrever de novo, a próxima mensagem sai normalmente.";

// O mesmo motivo com o nome do canal certo (antes todo "fora da janela" dizia WhatsApp, inclusive no Instagram).
export function windowClosedReason(kind: string | null | undefined): string {
  if (kind === "instagram") return "O cliente não escreve no Instagram há mais tempo do que a Meta permite para responder. A mensagem não foi enviada. Se ele escrever de novo, a próxima mensagem sai normalmente.";
  if (kind === "whatsapp") return WINDOW_CLOSED_REASON;
  return "O prazo do canal para responder a este cliente já passou. A mensagem não foi enviada. Se ele escrever de novo, a próxima mensagem sai normalmente.";
}

// Erro temporário (5xx/429, comprovadamente não entregue): até 3 tentativas no total, com espera crescente entre elas.
export const MAX_SEND_ATTEMPTS = 3;
const RETRY_DELAY_MINUTES = [5, 15] as const; // depois da 1ª e da 2ª falha; a 3ª falha encerra
// failedAttempts = quantas tentativas já falharam, contando a atual. Devolve a espera em minutos, ou null se acabou o teto.
export function retryDelayMinutes(failedAttempts: number): number | null {
  return failedAttempts >= MAX_SEND_ATTEMPTS ? null : RETRY_DELAY_MINUTES[failedAttempts - 1] ?? RETRY_DELAY_MINUTES.at(-1)!;
}

// Avisos na criação, sem bloquear (a tela mostra; o envio ainda confere na hora).
export function machineWarnings(steps: { delay_minutes: number; channels: string[] }[]): string[] {
  const out: string[] = [];
  if (steps.some((st) => st.channels.length > 1)) out.push("Num passo com mais de um canal, quem estiver em todos eles recebe a mensagem em cada um.");
  if (steps.some((st) => st.channels.includes("whatsapp") && st.delay_minutes > 24 * 60)) {
    out.push("No WhatsApp oficial (API da Meta), a mensagem só sai até 24h depois da última mensagem do cliente. Com atraso maior que 24h, ela pode não sair por esse motivo. No WhatsApp por QR Code essa regra não existe.");
  }
  if (steps.some((st) => st.channels.includes("email"))) out.push("O e-mail sai com o remetente e o template escolhidos em Marketing Digital › E-mail Marketing, só para quem não se descadastrou, e só quando o serviço de e-mail estiver ligado.");
  out.push("Alterar atraso, gatilho ou canais vale só para os próximos eventos; o que já está na fila não muda. O texto vale também para a fila.");
  return out;
}

// Canal pronto para enviar? (existe, está conectado e não é o de ensaio.) "whatsapp" fica pronto com o oficial OU o por QR Code (F52).
export function channelReady(channels: { kind: string; status: string; settings?: unknown }[], kind: string): boolean {
  const kinds = machineChannelKinds(kind);
  return channels.some((c) => kinds.includes(c.kind) && c.status === "conectado" && !isEnsaioChannel(c.settings));
}

// Agenda desligada na tela (M6): os gatilhos e os modelos de agendamento somem; o que já existe aparece com o aviso, sem botão de ligar.
export const isAgendaTrigger = (t: string | null | undefined) => !!t && isMachineTrigger(t) && MACHINE_TRIGGERS[t].source === "agendamento";
export const triggersFor = (agendaOff: boolean, keep?: string | null): MachineTrigger[] =>
  (Object.keys(MACHINE_TRIGGERS) as MachineTrigger[]).filter((k) => !agendaOff || !isAgendaTrigger(k) || k === keep);
export const modelsFor = (agendaOff: boolean) => (agendaOff ? MACHINE_MODELS.filter((m) => !isAgendaTrigger(m.trigger)) : MACHINE_MODELS);
export const machineNeedsAgenda = (a: { kind: string; trigger_event?: string | null }) => automationNeedsAgenda(a, { appointment_id: null });
export const AGENDA_OFF_MESSAGE = "Esta máquina precisa do módulo de Agenda, que está desligado para a empresa.";
