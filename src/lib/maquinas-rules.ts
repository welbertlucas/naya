// Regras puras das máquinas criadas pelo usuário (kind = 'personalizada'): limites, gatilhos, validação do formulário
// e decisões do envio. Sem dependência de servidor, para a tela, a action, o motor e os testes usarem o mesmo código.
// Os limites também são garantidos no banco (migration 20261125000001): esta é só a primeira camada, com mensagens claras.

export const MACHINE_LIMITS = {
  maxOn: 20, // máquinas ligadas por empresa
  maxSteps: 3, // passos por máquina
  maxText: 1000, // caracteres por mensagem
  maxName: 80,
  maxDescription: 300,
  maxDelayMinutes: 30 * 24 * 60, // 30 dias
  perContactPerChannelPerDay: 3, // mensagens de máquinas por contato, por canal, por dia (no fuso da empresa)
  whatsappWindowMs: 24 * 60 * 60 * 1000,
} as const;

// Canais da C.1. O e-mail entra na C.2.
export const MACHINE_CHANNELS = ["whatsapp", "telegram"] as const;
export type MachineChannel = (typeof MACHINE_CHANNELS)[number];
export const isMachineChannel = (v: string): v is MachineChannel => (MACHINE_CHANNELS as readonly string[]).includes(v);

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
} as const;
export type MachineTrigger = keyof typeof MACHINE_TRIGGERS;
export const isMachineTrigger = (v: string): v is MachineTrigger => v in MACHINE_TRIGGERS;

export type MachineStep = { delay_minutes: number; text: string };

const UNIT_MINUTES: Record<string, number> = { minutos: 1, horas: 60, dias: 1440 };
export const DELAY_UNITS = Object.keys(UNIT_MINUTES);

// Atraso para mostrar na tela: 0 = "na hora"; senão a maior unidade exata.
export function delayLabel(minutes: number): string {
  if (minutes <= 0) return "assim que acontecer";
  if (minutes % 1440 === 0) return `${minutes / 1440} dia(s) depois`;
  if (minutes % 60 === 0) return `${minutes / 60} hora(s) depois`;
  return `${minutes} minuto(s) depois`;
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
  name: string; description: string; layer: string; trigger: string; channels: string[];
  steps: { text: string; delay: number; unit: string }[];
};
export type MachineParsed = {
  name: string; description: string | null; layer: MachineLayer; trigger: MachineTrigger; channels: MachineChannel[]; steps: MachineStep[];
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
  const channels = [...new Set(input.channels)].filter(isMachineChannel);
  if (channels.length !== new Set(input.channels).size || !channels.length) return { ok: false, error: "Marque pelo menos um canal de envio (WhatsApp ou Telegram)." };
  const filled = input.steps.filter((s) => s.text.trim());
  if (!filled.length) return { ok: false, error: "Escreva a mensagem do primeiro passo." };
  if (filled.length > MACHINE_LIMITS.maxSteps) return { ok: false, error: `Uma máquina tem no máximo ${MACHINE_LIMITS.maxSteps} passos.` };
  const steps: MachineStep[] = [];
  for (const [i, s] of filled.entries()) {
    const text = s.text.trim();
    if (text.length > MACHINE_LIMITS.maxText) return { ok: false, error: `A mensagem do passo ${i + 1} pode ter até ${MACHINE_LIMITS.maxText} caracteres.` };
    const unknown = unknownVariables(text, input.trigger);
    if (unknown.length) return { ok: false, error: `Passo ${i + 1}: ${unknown.map((k) => `{${k}}`).join(", ")} não existe para este gatilho. Use os botões “Inserir”.` };
    const factor = UNIT_MINUTES[s.unit];
    if (!factor || !Number.isInteger(s.delay) || s.delay < 0) return { ok: false, error: `Passo ${i + 1}: o atraso deve ser um número inteiro (0 ou mais).` };
    const delay_minutes = s.delay * factor;
    if (delay_minutes > MACHINE_LIMITS.maxDelayMinutes) return { ok: false, error: `Passo ${i + 1}: o atraso máximo é de 30 dias.` };
    steps.push({ delay_minutes, text });
  }
  return { ok: true, value: { name, description: description || null, layer: input.layer as MachineLayer, trigger: input.trigger, channels, steps } };
}

// O agendamento/a conversa ainda está como estava quando o gatilho disparou? Reconferido na hora do envio.
export function triggerStillHolds(trigger: MachineTrigger, state: { appointmentStatus?: string | null; appointmentStartsAt?: string | null; conversationStatus?: string | null }, now: Date): string | null {
  const spec = MACHINE_TRIGGERS[trigger];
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

// Avisos na criação, sem bloquear (a tela mostra; o envio ainda confere na hora).
export function machineWarnings(channels: string[], steps: { delay_minutes: number }[]): string[] {
  const out: string[] = [];
  if (channels.length > 1) out.push("Quem estiver em todos os canais marcados recebe a mensagem em cada um.");
  if (channels.includes("whatsapp") && steps.some((s) => s.delay_minutes > 24 * 60)) {
    out.push("No WhatsApp, a mensagem só sai até 24h depois da última mensagem do cliente (regra da Meta). Com atraso maior que 24h, ela pode falhar com esse motivo.");
  }
  out.push("Alterar atraso, gatilho ou canais vale só para os próximos eventos; o que já está na fila não muda. O texto vale também para a fila.");
  return out;
}

// Canal pronto para enviar? (existe e está conectado.)
export function channelReady(channels: { kind: string; status: string }[], kind: string): boolean {
  return channels.some((c) => c.kind === kind && c.status === "conectado");
}
