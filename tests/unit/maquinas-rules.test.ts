// Regras puras das máquinas personalizadas (C.1): validação do formulário, limites, gatilho ainda válido, teto diário e
// janela de 24h do WhatsApp.
import { describe, expect, it } from "vitest";
import {
  channelReady, dailyCapReached, delayLabel, hasUnfilledVariable, MACHINE_LIMITS, machineWarnings, splitDelay, triggerStillHolds, unknownVariables,
  validateMachine, whatsappWindowOpen, type MachineInput,
} from "@/lib/maquinas-rules";

const base = (over: Partial<MachineInput> = {}): MachineInput => ({
  name: "Pós-atendimento", description: "", layer: "depois", trigger: "compareceu", channels: ["whatsapp"],
  steps: [{ text: "Oi, {primeiro_nome}! Como foi {servico}?", delay: 2, unit: "horas" }], ...over,
});

describe("validateMachine", () => {
  it("aceita uma máquina válida e converte o atraso para minutos", () => {
    const r = validateMachine(base());
    expect(r.ok && r.value.steps).toEqual([{ delay_minutes: 120, text: "Oi, {primeiro_nome}! Como foi {servico}?" }]);
  });
  it("canais: pelo menos um, só WhatsApp/Telegram, sem repetição; e-mail ainda não existe (C.2)", () => {
    expect(validateMachine(base({ channels: [] })).ok).toBe(false);
    expect(validateMachine(base({ channels: ["email"] })).ok).toBe(false);
    expect(validateMachine(base({ channels: ["whatsapp", "telegram", "email"] })).ok).toBe(false);
    const both = validateMachine(base({ channels: ["whatsapp", "telegram", "whatsapp"] }));
    expect(both.ok && both.value.channels).toEqual(["whatsapp", "telegram"]);
  });
  it("até 3 passos; passos em branco são ignorados", () => {
    const s = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `msg ${i}`, delay: i, unit: "dias" }));
    expect(validateMachine(base({ steps: s(3) })).ok).toBe(true);
    const four = validateMachine(base({ steps: s(4) }));
    expect(!four.ok && four.error).toMatch(/no máximo 3 passos/);
    const blank = validateMachine(base({ steps: [...s(1), { text: "  ", delay: 1, unit: "dias" }] }));
    expect(blank.ok && blank.value.steps).toHaveLength(1);
    expect(validateMachine(base({ steps: [{ text: " ", delay: 0, unit: "dias" }] })).ok).toBe(false);
  });
  it("texto de até 1.000 caracteres; atraso inteiro de 0 a 30 dias", () => {
    expect(validateMachine(base({ steps: [{ text: "x".repeat(MACHINE_LIMITS.maxText), delay: 0, unit: "minutos" }] })).ok).toBe(true);
    expect(validateMachine(base({ steps: [{ text: "x".repeat(MACHINE_LIMITS.maxText + 1), delay: 0, unit: "minutos" }] })).ok).toBe(false);
    expect(validateMachine(base({ steps: [{ text: "a", delay: 31, unit: "dias" }] })).ok).toBe(false);
    expect(validateMachine(base({ steps: [{ text: "a", delay: 30, unit: "dias" }] })).ok).toBe(true);
    expect(validateMachine(base({ steps: [{ text: "a", delay: -1, unit: "dias" }] })).ok).toBe(false);
    expect(validateMachine(base({ steps: [{ text: "a", delay: 1.5, unit: "horas" }] })).ok).toBe(false);
    expect(validateMachine(base({ steps: [{ text: "a", delay: 1, unit: "semanas" }] })).ok).toBe(false);
  });
  it("recusa variável que o gatilho não oferece", () => {
    const r = validateMachine(base({ trigger: "conversa_encerrada", steps: [{ text: "Seu horário era {hora}", delay: 0, unit: "minutos" }] }));
    expect(!r.ok && r.error).toMatch(/\{hora\}/);
    expect(validateMachine(base({ trigger: "conversa_encerrada", steps: [{ text: "Obrigada, {primeiro_nome}!", delay: 0, unit: "minutos" }] })).ok).toBe(true);
  });
  it("nome, camada e gatilho obrigatórios e válidos", () => {
    expect(validateMachine(base({ name: " " })).ok).toBe(false);
    expect(validateMachine(base({ layer: "xyz" })).ok).toBe(false);
    expect(validateMachine(base({ trigger: "aniversario" })).ok).toBe(false); // aniversário é a C.3
  });
});

describe("variáveis", () => {
  it("unknownVariables / hasUnfilledVariable", () => {
    expect(unknownVariables("{hora} {x} {x}", "conversa_encerrada")).toEqual(["hora", "x"]);
    expect(hasUnfilledVariable("Oi {primeiro_nome}")).toBe(true);
    expect(hasUnfilledVariable("Oi Carla")).toBe(false);
  });
});

describe("triggerStillHolds (reconferido na hora do envio)", () => {
  const now = new Date("2026-10-01T14:00:00-03:00");
  const future = "2026-10-02T10:00:00-03:00";
  it("agendamento criado: segue marcado/confirmado e no futuro", () => {
    expect(triggerStillHolds("agendamento_criado", { appointmentStatus: "marcado", appointmentStartsAt: future }, now)).toBeNull();
    expect(triggerStillHolds("agendamento_criado", { appointmentStatus: "cancelado", appointmentStartsAt: future }, now)).toMatch(/mudou/);
    expect(triggerStillHolds("agendamento_criado", { appointmentStatus: "marcado", appointmentStartsAt: "2026-10-01T10:00:00-03:00" }, now)).toMatch(/passou/);
    expect(triggerStillHolds("agendamento_criado", {}, now)).toMatch(/não existe/);
  });
  it("compareceu / faltou / cancelou: a situação tem de continuar a mesma", () => {
    expect(triggerStillHolds("compareceu", { appointmentStatus: "compareceu" }, now)).toBeNull();
    expect(triggerStillHolds("compareceu", { appointmentStatus: "faltou" }, now)).not.toBeNull();
    expect(triggerStillHolds("faltou", { appointmentStatus: "faltou" }, now)).toBeNull();
    expect(triggerStillHolds("cancelou", { appointmentStatus: "cancelado" }, now)).toBeNull();
    expect(triggerStillHolds("cancelou", { appointmentStatus: "marcado" }, now)).not.toBeNull();
  });
  it("conversa encerrada: reaberta = fora de contexto", () => {
    expect(triggerStillHolds("conversa_encerrada", { conversationStatus: "encerrada" }, now)).toBeNull();
    expect(triggerStillHolds("conversa_encerrada", { conversationStatus: "ia" }, now)).toMatch(/reaberta/);
  });
});

describe("teto diário, janela do WhatsApp, avisos", () => {
  it("3 mensagens por contato, por canal, por dia", () => {
    expect(dailyCapReached(2)).toBe(false);
    expect(dailyCapReached(3)).toBe(true);
  });
  it("WhatsApp: janela de 24h desde a última mensagem do cliente", () => {
    const now = new Date("2026-10-02T12:00:00Z");
    expect(whatsappWindowOpen("2026-10-01T13:00:00Z", now)).toBe(true);
    expect(whatsappWindowOpen("2026-10-01T11:59:00Z", now)).toBe(false);
    expect(whatsappWindowOpen(null, now)).toBe(false);
  });
  it("aviso de mais de um canal e de atraso > 24h no WhatsApp", () => {
    expect(machineWarnings(["whatsapp", "telegram"], [{ delay_minutes: 0 }]).join(" ")).toMatch(/em cada um/);
    expect(machineWarnings(["whatsapp"], [{ delay_minutes: 1500 }]).join(" ")).toMatch(/24h/);
    expect(machineWarnings(["telegram"], [{ delay_minutes: 1500 }]).join(" ")).not.toMatch(/Meta/);
  });
  it("delayLabel / splitDelay / channelReady", () => {
    expect(delayLabel(0)).toMatch(/assim que/);
    expect(delayLabel(1440)).toBe("1 dia(s) depois");
    expect(delayLabel(90)).toBe("90 minuto(s) depois");
    expect(splitDelay(120)).toEqual({ value: 2, unit: "horas" });
    expect(splitDelay(0)).toEqual({ value: 0, unit: "minutos" });
    expect(channelReady([{ kind: "telegram", status: "conectado" }], "telegram")).toBe(true);
    expect(channelReady([{ kind: "telegram", status: "erro" }], "telegram")).toBe(false);
    expect(channelReady([], "whatsapp")).toBe(false);
  });
});
