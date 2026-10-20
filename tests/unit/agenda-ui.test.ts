// Agenda, etapa 1: prontidão ("Agenda pronta?"), motivo de não haver horário, aviso de fora do expediente e busca de contato.
// Tudo é função pura: nada de banco, rede ou tela.
import { describe, expect, it, vi } from "vitest";
import { agendaReadiness, explainNoSlots, filterContacts, formatDays, outsideHours, type NoSlotsInput, type ReadinessInput } from "@/lib/agenda-ui";
vi.mock("server-only", () => ({}));

const settings = { days: [1, 2, 3, 4, 5], open: "09:00", close: "18:00", bookingEnabled: false, needsApproval: true };
const ok = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
  settings, offerings: [{ id: "s1", durationMin: 60 }], professionals: [{ id: "p1" }], links: [], ...over,
});
const failing = (r: ReturnType<typeof agendaReadiness>) => r.items.filter((i) => !i.ok).map((i) => i.key);

describe("Agenda pronta?", () => {
  it("um único serviço e um único profissional bastam", () => {
    const r = agendaReadiness(ok());
    expect(r.ready).toBe(true);
    expect(failing(r)).toEqual([]);
  });

  it("não depende do agendamento online estar ligado, e o informa à parte", () => {
    expect(agendaReadiness(ok()).online).toEqual({ enabled: false, needsApproval: true });
    const on = agendaReadiness(ok({ settings: { ...settings, bookingEnabled: true } }));
    expect(on.ready).toBe(true);
    expect(on.online.enabled).toBe(true);
    // Ligado, mas sem serviço nem profissional: continua não pronta.
    const empty = agendaReadiness(ok({ settings: { ...settings, bookingEnabled: true }, offerings: [], professionals: [] }));
    expect(empty.ready).toBe(false);
    expect(empty.online.enabled).toBe(true);
  });

  it("sem serviço e sem profissional: aponta os dois, cada um com atalho para Serviços e profissionais", () => {
    const r = agendaReadiness(ok({ offerings: [], professionals: [] }));
    expect(r.ready).toBe(false);
    expect(failing(r)).toEqual(["servico", "profissional"]);
    expect(r.items.filter((i) => !i.ok).every((i) => i.fix === "cadastros")).toBe(true);
    expect(r.items.every((i) => !/error|undefined|null/i.test(i.detail))).toBe(true);
  });

  it("só falta profissional ou só falta serviço", () => {
    expect(failing(agendaReadiness(ok({ professionals: [] })))).toEqual(["profissional"]);
    expect(failing(agendaReadiness(ok({ offerings: [] })))).toEqual(["servico"]);
  });

  it("dias e horário: sem dia marcado, ou fechando antes de abrir, mandam para Atendimento e agenda", () => {
    const noDays = agendaReadiness(ok({ settings: { ...settings, days: [] } }));
    expect(failing(noDays)).toContain("horario");
    expect(noDays.items[0]).toMatchObject({ ok: false, fix: "atendimento" });
    const inverted = agendaReadiness(ok({ settings: { ...settings, open: "18:00", close: "09:00" } }));
    expect(inverted.items[0].detail).toMatch(/depois do horário de abertura/);
    expect(agendaReadiness(ok({ settings: null })).ready).toBe(false);
  });

  it("serviço restrito a profissional pausado não conta como agendável", () => {
    const r = agendaReadiness(ok({ links: [{ professional_id: "pausado", offering_id: "s1" }] }));
    expect(r.ready).toBe(false);
    expect(failing(r)).toEqual(["habilitacao"]);
    // Com um profissional ativo habilitado, volta a ficar pronta.
    expect(agendaReadiness(ok({ links: [{ professional_id: "p1", offering_id: "s1" }] })).ready).toBe(true);
    // Basta um serviço fazível entre vários.
    const two = agendaReadiness(ok({ offerings: [{ id: "s1", durationMin: 60 }, { id: "s2", durationMin: 30 }], links: [{ professional_id: "pausado", offering_id: "s1" }] }));
    expect(two.ready).toBe(true);
  });

  it("serviço mais longo que o expediente não deixa a agenda pronta; sem duração vale 60 min como na página pública", () => {
    expect(failing(agendaReadiness(ok({ offerings: [{ id: "s1", durationMin: 600 }] })))).toEqual(["duracao"]);
    expect(agendaReadiness(ok({ offerings: [{ id: "s1", durationMin: null }] })).ready).toBe(true);
    expect(agendaReadiness(ok({ settings: { ...settings, open: "09:00", close: "09:30" }, offerings: [{ id: "s1", durationMin: null }] })).ready).toBe(false);
  });

  it("formata os dias de atendimento", () => {
    expect(formatDays([1, 2, 3, 4, 5])).toBe("Seg a Sex");
    expect(formatDays([1, 2, 3, 4, 5, 6])).toBe("Seg a Sáb");
    expect(formatDays([1, 3, 5])).toBe("Seg, Qua, Sex");
    expect(formatDays([])).toBe("");
  });
});

// 2026-11-09 é segunda-feira. Relógio fixo: segunda 09:00 em Brasília (12:00Z).
const NOW = Date.parse("2026-11-09T12:00:00Z");
const base: NoSlotsInput = {
  settings: { days: [1, 2, 3, 4, 5], open: "09:00", close: "18:00", step: 30, notice: 2, maxDays: 30 },
  day: "2026-11-10", today: "2026-11-09", nowMs: NOW, durationMin: 60, servicePros: 2, chosenPro: null, anyHeld: false,
};

describe("Por que não há horário", () => {
  it("cada causa que os dados provam tem o seu motivo", () => {
    expect(explainNoSlots({ ...base, servicePros: 0 }).code).toBe("sem_profissional");
    expect(explainNoSlots({ ...base, chosenPro: { doesService: false } }).code).toBe("profissional_nao_faz");
    expect(explainNoSlots({ ...base, day: "2026-11-08" }).code).toBe("data_passada");
    const sunday = explainNoSlots({ ...base, day: "2026-11-15" });
    expect(sunday.code).toBe("dia_fechado");
    expect(sunday.message).toMatch(/domingo/);
    expect(explainNoSlots({ ...base, day: "2026-12-30" }).code).toBe("fora_da_janela");
    expect(explainNoSlots({ ...base, durationMin: 600 }).code).toBe("servico_maior");
  });

  it("antecedência mínima: hoje, tarde demais para qualquer horário", () => {
    // 17:30 em Brasília, com 2 h de antecedência: o último horário (17:00) já passou.
    const late = Date.parse("2026-11-09T20:30:00Z");
    expect(explainNoSlots({ ...base, day: "2026-11-09", nowMs: late }).code).toBe("antecedencia");
    // Mesmo dia, de manhã: sobram horários, então a causa é a agenda cheia.
    expect(explainNoSlots({ ...base, day: "2026-11-09" }).code).toBe("ocupado");
  });

  it("agenda cheia: todos ocupados, ou o profissional escolhido; reservas de outras pessoas têm texto próprio", () => {
    expect(explainNoSlots(base)).toMatchObject({ code: "ocupado", message: expect.stringMatching(/Todos os profissionais/) });
    expect(explainNoSlots({ ...base, chosenPro: { doesService: true } }).message).toMatch(/Esse profissional/);
    expect(explainNoSlots({ ...base, anyHeld: true }).code).toBe("reservado");
  });

  it("a ordem não confunde dia fechado com profissional ausente quando não há quem faça o serviço", () => {
    expect(explainNoSlots({ ...base, servicePros: 0, day: "2026-11-15" }).code).toBe("sem_profissional");
  });
});

describe("Horário fora do expediente", () => {
  const hours = { days: [1, 2, 3, 4, 5], open: "09:00", close: "18:00" };
  it("dentro do expediente não avisa", () => {
    expect(outsideHours(hours, "2026-11-10", "09:00", 60)).toBeNull();
    expect(outsideHours(hours, "2026-11-10", "17:00", 60)).toBeNull();
  });
  it("antes de abrir, no fechamento e depois dele avisam", () => {
    expect(outsideHours(hours, "2026-11-10", "08:30", 30)).toMatch(/fora do expediente \(09:00 às 18:00\)/);
    expect(outsideHours(hours, "2026-11-10", "18:00", 30)).toMatch(/fora do expediente/);
    expect(outsideHours(hours, "2026-11-10", "22:00", null)).toMatch(/fora do expediente/);
  });
  it("termina depois do fechamento", () => {
    expect(outsideHours(hours, "2026-11-10", "17:30", 60)).toMatch(/termina depois do fechamento/);
    expect(outsideHours(hours, "2026-11-10", "17:30", null)).toBeNull();
  });
  it("dia sem atendimento", () => {
    expect(outsideHours(hours, "2026-11-15", "10:00", 30)).toMatch(/Domingo não é dia de atendimento/);
  });
  it("sem data ou hora completas não avisa (o campo ainda está sendo preenchido)", () => {
    expect(outsideHours(hours, "", "10:00", 30)).toBeNull();
    expect(outsideHours(hours, "2026-11-10", "", 30)).toBeNull();
  });
});

describe("Busca de contato", () => {
  const contacts = [
    { id: "1", name: "Ana Souza", phone: "5511999990001" },
    { id: "2", name: "Mariana Lima", phone: "5511988880002" },
    { id: "3", name: "João Álvares", phone: null },
    { id: "4", name: null, phone: "5511977770003" },
  ];
  it("acha por parte do nome, sem acento nem maiúscula; quem começa pelo termo vem primeiro", () => {
    expect(filterContacts(contacts, "ana").map((c) => c.id)).toEqual(["1", "2"]);
    expect(filterContacts(contacts, "joao").map((c) => c.id)).toEqual(["3"]);
    expect(filterContacts(contacts, "ÁLVARES").map((c) => c.id)).toEqual(["3"]);
  });
  it("acha por telefone a partir de 3 dígitos, mesmo digitado com máscara", () => {
    expect(filterContacts(contacts, "(11) 98888").map((c) => c.id)).toEqual(["2"]);
    expect(filterContacts(contacts, "0003").map((c) => c.id)).toEqual(["4"]);
    expect(filterContacts(contacts, "99")).toEqual([]);
  });
  it("busca vazia ou sem resultado devolve lista vazia (nunca cria contato)", () => {
    expect(filterContacts(contacts, "")).toEqual([]);
    expect(filterContacts(contacts, "zzz")).toEqual([]);
  });
  it("respeita o limite", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: `Cliente ${i}`, phone: null }));
    expect(filterContacts(many, "cliente")).toHaveLength(8);
    expect(filterContacts(many, "cliente", 3)).toHaveLength(3);
  });
});
