// Regras puras das máquinas personalizadas (C.1): validação do formulário, limites, gatilho ainda válido, teto diário e
// janela de 24h do WhatsApp.
import { describe, expect, it } from "vitest";
import {
  channelReady, dailyCapReached, delayLabel, hasUnfilledVariable, isMachineTrigger, MACHINE_LIMITS, MACHINE_MODELS, MACHINE_TRIGGERS, machineModel, machineStopReason, machineWarnings, splitDelay, triggerStillHolds, unknownVariables,
  validateMachine, whatsappWindowOpen, type MachineInput,
} from "@/lib/maquinas-rules";

const base = (over: Partial<MachineInput> = {}): MachineInput => ({
  name: "Pós-atendimento", description: "", layer: "depois", trigger: "compareceu", channels: ["whatsapp"],
  steps: [{ text: "Oi, {primeiro_nome}! Como foi {servico}?", delay: 2, unit: "horas" }], ...over,
});

describe("validateMachine", () => {
  it("aceita uma máquina válida e converte o atraso para minutos", () => {
    const r = validateMachine(base());
    expect(r.ok && r.value.steps).toEqual([{ delay_minutes: 120, text: "Oi, {primeiro_nome}! Como foi {servico}?", channels: ["whatsapp"] }]);
  });
  it("canais: pelo menos um, só WhatsApp, sem repetição; e-mail ainda não existe (C.2); o Telegram foi encerrado e é recusado", () => {
    expect(validateMachine(base({ channels: [] })).ok).toBe(false);
    expect(validateMachine(base({ channels: ["email"] })).ok).toBe(false);
    expect(validateMachine(base({ channels: ["telegram"] })).ok).toBe(false);
    expect(validateMachine(base({ channels: ["whatsapp", "telegram"] })).ok).toBe(false);
    expect(validateMachine(base({ channels: ["whatsapp", "telegram", "email"] })).ok).toBe(false);
    const both = validateMachine(base({ channels: ["whatsapp", "whatsapp"] }));
    expect(both.ok && both.value.channels).toEqual(["whatsapp"]);
  });
  it("canal por passo: cada passo escolhe o seu; a máquina fica com a união; passo sem canal usa o padrão; Telegram em qualquer passo é recusado", () => {
    const r = validateMachine(base({ channels: undefined, steps: [
      { text: "a", delay: 0, unit: "minutos", channels: ["whatsapp"] },
      { text: "b", delay: 1, unit: "dias", channels: ["whatsapp", "whatsapp"] },
    ] }));
    expect(r.ok && r.value.steps.map((st) => st.channels)).toEqual([["whatsapp"], ["whatsapp"]]);
    expect(r.ok && r.value.channels).toEqual(["whatsapp"]);
    const mixed = validateMachine(base({ channels: ["whatsapp"], steps: [{ text: "a", delay: 0, unit: "minutos" }, { text: "b", delay: 1, unit: "dias", channels: ["whatsapp"] }] }));
    expect(mixed.ok && mixed.value.steps.map((st) => st.channels)).toEqual([["whatsapp"], ["whatsapp"]]);
    expect(validateMachine(base({ channels: undefined, steps: [{ text: "a", delay: 0, unit: "minutos", channels: ["telegram"] }] })).ok).toBe(false);
    expect(validateMachine(base({ channels: ["whatsapp"], steps: [{ text: "a", delay: 0, unit: "minutos" }, { text: "b", delay: 1, unit: "dias", channels: ["whatsapp", "telegram"] }] })).ok).toBe(false);
  });
  it("canal por passo: obrigatório em cada passo; e-mail e canais desconhecidos são recusados", () => {
    const none = validateMachine(base({ channels: undefined, steps: [{ text: "a", delay: 0, unit: "minutos" }] }));
    expect(!none.ok && none.error).toMatch(/Passo 1: marque por onde/);
    const second = validateMachine(base({ channels: undefined, steps: [{ text: "a", delay: 0, unit: "minutos", channels: ["whatsapp"] }, { text: "b", delay: 1, unit: "dias", channels: [] }] }));
    expect(!second.ok && second.error).toMatch(/Passo 2/);
    expect(validateMachine(base({ channels: undefined, steps: [{ text: "a", delay: 0, unit: "minutos", channels: ["email"] }] })).ok).toBe(false);
    expect(validateMachine(base({ channels: undefined, steps: [{ text: "a", delay: 0, unit: "minutos", channels: ["instagram"] }] })).ok).toBe(false);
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
    expect(machineWarnings([{ delay_minutes: 0, channels: ["whatsapp", "email"] }]).join(" ")).toMatch(/em cada um/);
    expect(machineWarnings([{ delay_minutes: 0, channels: ["whatsapp"] }]).join(" ")).not.toMatch(/em cada um/);
    expect(machineWarnings([{ delay_minutes: 1500, channels: ["whatsapp"] }]).join(" ")).toMatch(/24h/);
    expect(machineWarnings([{ delay_minutes: 1500, channels: ["email"] }]).join(" ")).not.toMatch(/Meta/);
  });
  it("delayLabel / splitDelay / channelReady", () => {
    expect(delayLabel(0)).toMatch(/assim que/);
    expect(delayLabel(1440)).toBe("1 dia(s) depois");
    expect(delayLabel(90)).toBe("90 minuto(s) depois");
    expect(splitDelay(120)).toEqual({ value: 2, unit: "horas" });
    expect(splitDelay(0)).toEqual({ value: 0, unit: "minutos" });
    expect(channelReady([{ kind: "whatsapp", status: "conectado" }], "whatsapp")).toBe(true);
    expect(channelReady([{ kind: "whatsapp", status: "erro" }], "whatsapp")).toBe(false);
    expect(channelReady([{ kind: "telegram", status: "conectado" }], "whatsapp")).toBe(false); // o Telegram encerrado nunca deixa uma máquina "pronta"
    expect(channelReady([], "whatsapp")).toBe(false);
  });
});

describe("E-mail como canal de passo", () => {
  const TPL = "11111111-1111-4111-8111-111111111111";
  const email = (over = {}) => ({ text: "", delay: 0, unit: "minutos", channels: ["email"], email_template_id: TPL, ...over });
  it("passo só de e-mail não precisa de texto e guarda o template; a máquina fica com o canal e-mail", () => {
    const r = validateMachine(base({ channels: undefined, steps: [{ text: "Oi", delay: 0, unit: "minutos", channels: ["whatsapp"] }, email({ delay: 1, unit: "dias" })] }));
    expect(r.ok && r.value.steps).toEqual([
      { delay_minutes: 0, text: "Oi", channels: ["whatsapp"] },
      { delay_minutes: 1440, channels: ["email"], email_template_id: TPL },
    ]);
    expect(r.ok && r.value.channels).toEqual(["whatsapp", "email"]);
  });
  it("passo com chat + e-mail exige o texto E o template; e-mail exige template válido", () => {
    const both = validateMachine(base({ channels: undefined, steps: [email({ channels: ["whatsapp", "email"], text: "" })] }));
    expect(!both.ok && both.error).toMatch(/Passo 1: escreva a mensagem do chat/);
    expect(validateMachine(base({ channels: undefined, steps: [email({ channels: ["whatsapp", "email"], text: "Oi" })] })).ok).toBe(true);
    const noTpl = validateMachine(base({ channels: undefined, steps: [{ text: "Oi", delay: 0, unit: "minutos", channels: ["email"] }] }));
    expect(!noTpl.ok && noTpl.error).toMatch(/escolha o template/);
    expect(validateMachine(base({ channels: undefined, steps: [email({ email_template_id: "x" })] })).ok).toBe(false);
  });
  it("só o passo de chat valida as variáveis do texto (o template é conferido pela action)", () => {
    expect(validateMachine(base({ trigger: "conversa_encerrada", channels: undefined, steps: [email()] })).ok).toBe(true);
    expect(validateMachine(base({ trigger: "conversa_encerrada", channels: undefined, steps: [{ text: "às {hora}", delay: 0, unit: "minutos", channels: ["whatsapp"] }] })).ok).toBe(false);
  });
  it("passo em branco (sem texto e sem e-mail) é ignorado", () => {
    const r = validateMachine(base({ channels: undefined, steps: [email(), { text: "", delay: 0, unit: "minutos", channels: [] }] }));
    expect(r.ok && r.value.steps).toHaveLength(1);
  });
});

describe("stop_when e cooldown_days (F40)", () => {
  const base = { name: "M", description: "", layer: "depois", trigger: "compareceu", channels: ["whatsapp"], steps: [{ text: "Oi", delay: 0, unit: "minutos" }] };
  const value = (over: object) => { const r = validateMachine({ ...base, ...over }); if (!r.ok) throw new Error(r.error); return r.value; };

  it("sem nada: stop_when nulo e cooldown nulo (comportamento de antes)", () => {
    expect(value({})).toMatchObject({ stop_when: null, cooldown_days: null });
    expect(value({ stop_when: [], cooldown_days: null })).toMatchObject({ stop_when: null, cooldown_days: null });
  });
  it("aceita os dois valores, sem repetição e em ordem fixa", () => {
    expect(value({ stop_when: ["agendamento_mudou", "respondeu", "respondeu"] }).stop_when).toEqual(["respondeu", "agendamento_mudou"]);
  });
  it("recusa condição desconhecida", () => {
    expect(validateMachine({ ...base, stop_when: ["abriu_email"] })).toEqual({ ok: false, error: "Condição de parada inválida." });
  });
  it("cooldown: inteiro de 0 a 365; 0 vira 'sem intervalo'", () => {
    expect(value({ cooldown_days: 0 }).cooldown_days).toBeNull();
    expect(value({ cooldown_days: 30 }).cooldown_days).toBe(30);
    expect(value({ cooldown_days: 365 }).cooldown_days).toBe(365);
    for (const bad of [-1, 366, 1.5, Number.NaN]) expect(validateMachine({ ...base, cooldown_days: bad }).ok).toBe(false);
  });
});

describe("machineStopReason", () => {
  const none = { repliedSinceEvent: false, appointmentCreatedSinceEvent: false };
  it("sem stop_when nunca para", () => {
    expect(machineStopReason(null, "conversa_encerrada", { repliedSinceEvent: true, appointmentCreatedSinceEvent: true })).toBeNull();
    expect(machineStopReason([], "conversa_encerrada", { repliedSinceEvent: true, appointmentCreatedSinceEvent: true })).toBeNull();
  });
  it("respondeu vale em qualquer gatilho", () => {
    for (const t of ["compareceu", "conversa_encerrada"] as const) expect(machineStopReason(["respondeu"], t, { ...none, repliedSinceEvent: true })).toMatch(/respondeu/);
    expect(machineStopReason(["respondeu"], "compareceu", none)).toBeNull();
  });
  it("agendamento_mudou: só em gatilho sem agendamento; nos de agendamento quem decide é triggerStillHolds", () => {
    expect(machineStopReason(["agendamento_mudou"], "conversa_encerrada", { ...none, appointmentCreatedSinceEvent: true })).toMatch(/agendou/);
    expect(machineStopReason(["agendamento_mudou"], "compareceu", { ...none, appointmentCreatedSinceEvent: true })).toBeNull();
  });
});

describe("gatilho aniversario (F40, parte 2)", () => {
  const input = (text: string): MachineInput => ({
    name: "Parabéns", description: "", layer: "depois", trigger: "aniversario", channels: ["whatsapp"], steps: [{ text, delay: 0, unit: "minutos" }],
  });
  it("é um gatilho válido de máquina personalizada, com origem 'contato'", () => {
    expect(isMachineTrigger("aniversario")).toBe(true);
    expect(MACHINE_TRIGGERS.aniversario.source).toBe("contato");
    expect(validateMachine(input("Feliz aniversário, {primeiro_nome}!"))).toMatchObject({ ok: true, value: { trigger: "aniversario" } });
  });
  it("só oferece variáveis do contato: {servico}, {data}, {hora} e {profissional} são recusadas", () => {
    expect(MACHINE_TRIGGERS.aniversario.vars).toEqual(["primeiro_nome", "nome", "empresa", "assistente"]);
    for (const v of ["servico", "data", "hora", "profissional"]) {
      expect(validateMachine(input(`Oi {primeiro_nome}, {${v}}`))).toMatchObject({ ok: false, error: expect.stringContaining(`{${v}}`) });
    }
    expect(unknownVariables("Oi {nome} da {empresa}", "aniversario")).toEqual([]);
  });
  it("triggerStillHolds: não há o que reconferir (o dia já foi decidido pelo banco), e stop_when 'agendou' vale", () => {
    expect(triggerStillHolds("aniversario", {}, new Date())).toBeNull();
    expect(machineStopReason(["agendamento_mudou"], "aniversario", { repliedSinceEvent: false, appointmentCreatedSinceEvent: true })).toMatch(/agendou/);
    expect(machineStopReason(["respondeu"], "aniversario", { repliedSinceEvent: true, appointmentCreatedSinceEvent: false })).toMatch(/respondeu/);
  });
});

describe("modelos prontos de máquina por evento (C.4)", () => {
  it("há os 4 modelos do desenho, com chaves únicas e gatilhos válidos", () => {
    expect(MACHINE_MODELS.map((m) => m.key)).toEqual(["aniversario", "pos_atendimento", "recuperacao_falta", "cancelou_remarcar"]);
    expect(new Set(MACHINE_MODELS.map((m) => m.key)).size).toBe(MACHINE_MODELS.length);
    expect(MACHINE_MODELS.map((m) => m.trigger)).toEqual(["aniversario", "compareceu", "faltou", "cancelou"]);
  });
  for (const m of MACHINE_MODELS) {
    it(`modelo '${m.key}' passa na validação do formulário como está (só variáveis do gatilho, atraso válido, parar quando válido)`, () => {
      const r = validateMachine({
        name: m.name, description: m.description, layer: m.layer, trigger: m.trigger, channels: ["whatsapp"],
        steps: m.steps.map((s) => ({ text: s.text, delay: splitDelay(s.delay_minutes).value, unit: splitDelay(s.delay_minutes).unit })),
        stop_when: m.stop_when, cooldown_days: m.cooldown_days,
      });
      expect(r).toMatchObject({ ok: true });
      if (r.ok) {
        expect(r.value.steps.map((s) => s.delay_minutes)).toEqual(m.steps.map((s) => s.delay_minutes)); // o atraso volta igual
        expect(r.value.steps.length).toBeLessThanOrEqual(MACHINE_LIMITS.maxSteps);
        expect(r.value.stop_when).toEqual(m.stop_when.length ? m.stop_when : null);
      }
      expect(m.name.length).toBeLessThanOrEqual(MACHINE_LIMITS.maxName);
    });
  }
  it("o modelo de aniversário não usa nenhuma informação de agendamento", () => {
    const text = MACHINE_MODELS.find((m) => m.key === "aniversario")!.steps.map((s) => s.text).join(" ");
    for (const v of ["servico", "data", "hora", "profissional"]) expect(text).not.toContain(`{${v}}`);
  });
  it("machineModel: acha pela chave; chave desconhecida ou ausente = null (formulário em branco)", () => {
    expect(machineModel("faltou")).toBeNull();
    expect(machineModel("recuperacao_falta")?.trigger).toBe("faltou");
    expect(machineModel(undefined)).toBeNull();
  });
});

describe("F52: WhatsApp por QR Code nas máquinas", () => {
  it("\"whatsapp\" fica pronto com o oficial OU o por QR; o de ensaio e o desconectado não contam", async () => {
    const { channelReady, machineChannelKinds } = await import("@/lib/maquinas-rules");
    expect(machineChannelKinds("whatsapp")).toEqual(["whatsapp", "whatsapp_gateway"]);
    expect(machineChannelKinds("email")).toEqual(["email"]);
    expect(channelReady([{ kind: "whatsapp_gateway", status: "conectado", settings: {} }], "whatsapp")).toBe(true);
    expect(channelReady([{ kind: "whatsapp_gateway", status: "conectado", settings: { f44_ensaio: true } }], "whatsapp")).toBe(false);
    expect(channelReady([{ kind: "whatsapp_gateway", status: "desconectado" }], "whatsapp")).toBe(false);
    expect(channelReady([{ kind: "whatsapp_gateway", status: "conectado", settings: { f44_ensaio: true } }, { kind: "whatsapp", status: "conectado" }], "whatsapp")).toBe(true);
  });
  it("a tela mostra por qual WhatsApp a mensagem sai", async () => {
    const { machineChannelStates } = await import("@/lib/maquinas-ui");
    const wa = (ch: { kind: string; status: string; settings?: unknown }[]) => machineChannelStates(ch).find((c) => c.kind === "whatsapp")!;
    expect(wa([{ kind: "whatsapp_gateway", status: "conectado" }])).toMatchObject({ ready: true, note: expect.stringMatching(/QR Code/) });
    expect(wa([{ kind: "whatsapp", status: "conectado" }]).note).toMatch(/API do WhatsApp/);
    expect(wa([{ kind: "whatsapp", status: "conectado" }, { kind: "whatsapp_gateway", status: "conectado" }]).note).toMatch(/conversou por último/);
    expect(wa([{ kind: "whatsapp_gateway", status: "conectado", settings: { f44_ensaio: true } }])).toMatchObject({ ready: false });
  });
});
