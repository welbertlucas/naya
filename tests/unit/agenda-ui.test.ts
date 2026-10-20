// Agenda, etapa 1: prontidão ("Agenda pronta?"), motivo de não haver horário, aviso de fora do expediente e busca de contato.
// Tudo é função pura: nada de banco, rede ou tela.
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BOOKING_DAYS, agendaReadiness, explainNoSlots, filterContacts, formatDays, normalizeBookingDays, outsideHours, type NoSlotsInput, type ReadinessInput } from "@/lib/agenda-ui";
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

  it("serviço restrito a profissional pausado sozinho não deixa a agenda pronta, e o aviso diz qual", () => {
    const r = agendaReadiness(ok({ offerings: [{ id: "s1", name: "Massagem", durationMin: 60 }], links: [{ professional_id: "pausado", offering_id: "s1" }] }));
    expect(r.ready).toBe(false);
    expect(failing(r)).toEqual(["combinacao"]);
    expect(r.items.find((i) => i.key === "combinacao")).toMatchObject({ fix: "cadastros" });
    expect(r.alerts).toMatchObject([{ offeringId: "s1", kind: "sem_profissional" }]);
    expect(r.alerts[0].message).toMatch(/Massagem/);
    // Com um profissional ativo habilitado, volta a ficar pronta, sem avisos.
    const fixed = agendaReadiness(ok({ links: [{ professional_id: "p1", offering_id: "s1" }] }));
    expect(fixed.ready).toBe(true);
    expect(fixed.alerts).toEqual([]);
  });

  it("outra combinação válida mantém a agenda pronta; o serviço problemático vira só aviso", () => {
    const r = agendaReadiness(ok({
      offerings: [{ id: "s1", name: "Massagem", durationMin: 60 }, { id: "s2", name: "Limpeza", durationMin: 30 }],
      links: [{ professional_id: "pausado", offering_id: "s1" }],
    }));
    expect(r.ready).toBe(true);
    expect(failing(r)).toEqual([]);
    expect(r.alerts.map((a) => [a.name, a.kind])).toEqual([["Massagem", "sem_profissional"]]);
    expect(r.items.find((i) => i.key === "combinacao")!.detail).toMatch(/1 serviço está pronto.*1 precisa de atenção/);
  });

  it("serviço mais longo que o expediente: sozinho bloqueia; havendo outro que cabe, só avisa", () => {
    const only = agendaReadiness(ok({ offerings: [{ id: "s1", name: "Dia de spa", durationMin: 600 }] }));
    expect(failing(only)).toEqual(["combinacao"]);
    expect(only.items.find((i) => i.key === "combinacao")).toMatchObject({ fix: "atendimento" });
    const both = agendaReadiness(ok({ offerings: [{ id: "s1", name: "Dia de spa", durationMin: 600 }, { id: "s2", name: "Corte", durationMin: 30 }] }));
    expect(both.ready).toBe(true);
    expect(both.alerts).toMatchObject([{ name: "Dia de spa", kind: "maior_que_expediente" }]);
    // Sem duração cadastrada vale 60 min, como na página pública.
    expect(agendaReadiness(ok({ offerings: [{ id: "s1", durationMin: null }] })).ready).toBe(true);
    expect(agendaReadiness(ok({ settings: { ...settings, open: "09:00", close: "09:30" }, offerings: [{ id: "s1", durationMin: null }] })).ready).toBe(false);
  });

  it("a combinação tem de ser a mesma: um serviço sem profissional + outro longo demais não somam uma agenda pronta", () => {
    const r = agendaReadiness(ok({
      offerings: [{ id: "s1", name: "A", durationMin: 60 }, { id: "s2", name: "B", durationMin: 600 }],
      links: [{ professional_id: "pausado", offering_id: "s1" }],
    }));
    expect(r.ready).toBe(false);
    expect(r.alerts.map((a) => a.kind).sort()).toEqual(["maior_que_expediente", "sem_profissional"]);
    expect(r.items.find((i) => i.key === "combinacao")!.detail).toMatch(/uns não têm profissional.*outros são mais longos/);
  });

  it("serviço longo e preso a profissional pausado gera um aviso só (a causa que vem primeiro)", () => {
    const r = agendaReadiness(ok({ offerings: [{ id: "s1", name: "A", durationMin: 600 }, { id: "s2", name: "B", durationMin: 30 }], links: [{ professional_id: "pausado", offering_id: "s1" }] }));
    expect(r.alerts).toHaveLength(1);
    expect(r.alerts[0].kind).toBe("sem_profissional");
  });

  it("sem expediente válido não cruza os cadastros nem avisa por serviço", () => {
    const r = agendaReadiness(ok({ settings: { ...settings, days: [] }, offerings: [{ id: "s1", durationMin: 600 }] }));
    expect(failing(r)).toEqual(["horario"]);
    expect(r.alerts).toEqual([]);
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

describe("Dias padrão", () => {
  it("o padrão é segunda a sábado, o mesmo default do banco", () => {
    expect(DEFAULT_BOOKING_DAYS).toEqual([1, 2, 3, 4, 5, 6]);
    expect(formatDays(DEFAULT_BOOKING_DAYS)).toBe("Seg a Sáb");
  });
  it("sem nenhum dia válido no formulário, grava o padrão (nunca uma lista vazia nem outra regra)", () => {
    expect(normalizeBookingDays([])).toEqual(DEFAULT_BOOKING_DAYS);
    expect(normalizeBookingDays([Number.NaN, 7, -1, 2.5])).toEqual(DEFAULT_BOOKING_DAYS);
  });
  it("com dias válidos, grava exatamente esses, em ordem e sem repetir", () => {
    expect(normalizeBookingDays([5, 1, 3, 3])).toEqual([1, 3, 5]);
    expect(normalizeBookingDays([0])).toEqual([0]);
    expect(normalizeBookingDays([6, 0, 9])).toEqual([0, 6]);
  });
  it("o padrão devolvido é uma cópia: alterá-lo não muda a constante", () => {
    normalizeBookingDays([]).push(0);
    expect(DEFAULT_BOOKING_DAYS).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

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

  it("'agenda cheia' só sai quando todas as outras causas foram descartadas, uma a uma", () => {
    // Parte de um caso que cai em "ocupado" e inclui cada causa por vez: nenhuma pode ser respondida como agenda cheia.
    expect(explainNoSlots(base).code).toBe("ocupado");
    const causes: [string, Partial<NoSlotsInput>][] = [
      ["sem_profissional", { servicePros: 0 }],
      ["profissional_nao_faz", { chosenPro: { doesService: false } }],
      ["data_passada", { day: "2026-11-08" }],
      ["dia_fechado", { day: "2026-11-15" }],
      ["fora_da_janela", { day: "2027-03-01" }],
      ["servico_maior", { durationMin: 601 }],
      ["antecedencia", { day: "2026-11-09", nowMs: Date.parse("2026-11-09T20:30:00Z") }],
      ["reservado", { anyHeld: true }],
    ];
    for (const [code, over] of causes) {
      const r = explainNoSlots({ ...base, ...over });
      expect(r.code, code).toBe(code);
      expect(r.code).not.toBe("ocupado");
    }
  });

  it("com várias causas ao mesmo tempo vale a primeira da ordem (profissional, data, dia, janela, duração, antecedência, reserva)", () => {
    // Domingo + além da janela + reservas: dia fechado vem antes da janela e da reserva.
    expect(explainNoSlots({ ...base, day: "2026-12-20", anyHeld: true }).code).toBe("dia_fechado");
    // Dia útil além da janela e serviço grande: janela vem antes da duração.
    expect(explainNoSlots({ ...base, day: "2027-03-01", durationMin: 601 }).code).toBe("fora_da_janela");
    // Antecedência vem antes de reserva: com tudo depois do aviso mínimo e reservas, a causa é a antecedência.
    expect(explainNoSlots({ ...base, day: "2026-11-09", nowMs: Date.parse("2026-11-09T20:30:00Z"), anyHeld: true }).code).toBe("antecedencia");
    // Reserva vem antes de agenda cheia.
    expect(explainNoSlots({ ...base, anyHeld: true, chosenPro: { doesService: true } }).code).toBe("reservado");
  });

  it("antecedência parcial: sobram horários depois do aviso mínimo, então a causa não é a antecedência", () => {
    // 10:30 de segunda, 2 h de aviso: restam horários a partir de 12:30, logo a falta é de vaga (agenda cheia).
    const mid = Date.parse("2026-11-09T13:30:00Z");
    expect(explainNoSlots({ ...base, day: "2026-11-09", nowMs: mid }).code).toBe("ocupado");
  });

  it("limite da janela: o último dia permitido ainda é avaliado como dia normal", () => {
    // Hoje + 30 dias (maxDays) = 2026-12-09, quarta-feira: dentro da janela. Um dia depois (quinta) já fica fora.
    expect(explainNoSlots({ ...base, day: "2026-12-09" }).code).toBe("ocupado");
    expect(explainNoSlots({ ...base, day: "2026-12-10" }).code).toBe("fora_da_janela");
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

describe("Agenda pronta? com horários por dia", () => {
  const weekRow = (weekday: number, over: Record<string, unknown> = {}) => ({ weekday, isOpen: true, open: "09:00", close: "18:00", bookFrom: null, bookUntil: null, ...over });
  it("pronta quando algum dia está aberto para agendamento; descreve a semana", () => {
    const r = agendaReadiness(ok({ settings: { ...settings, weekly: [weekRow(1), weekRow(2), weekRow(3), weekRow(6, { open: "08:00", close: "13:00" })] } }));
    expect(r.ready).toBe(true);
    expect(r.items[0].detail).toBe("Seg a Qua, 09:00 às 18:00 · Sáb, 08:00 às 13:00.");
  });
  it("todos os dias fechados nos horários por dia: não pronta, com a explicação certa", () => {
    const r = agendaReadiness(ok({ settings: { ...settings, weekly: [weekRow(1, { isOpen: false })] } }));
    expect(r.ready).toBe(false);
    expect(r.items[0].detail).toMatch(/Nenhum dia da semana está aberto/);
  });
  it("o serviço tem de caber na maior janela de agendamento da semana (não no funcionamento)", () => {
    const gym = (over: Record<string, unknown>) => agendaReadiness(ok({ settings: { ...settings, weekly: [weekRow(1, { open: "05:00", close: "23:00", ...over })] }, offerings: [{ id: "s1", name: "Avaliação", durationMin: 120 }] }));
    expect(gym({ bookFrom: "08:00", bookUntil: "09:00" }).ready).toBe(false); // janela de 1 h não comporta 2 h
    expect(gym({ bookFrom: "08:00", bookUntil: "20:00" }).ready).toBe(true);
  });
});

describe("Por que não há horário, com horário por dia e datas especiais", () => {
  const schedule = (over: Partial<import("@/lib/schedule-rules").Schedule> = {}) => ({ uniform: { days: [1, 2, 3, 4, 5], open: "09:00", close: "18:00" }, weekly: [], exceptions: [], ...over });
  it("data fechada cita o nome do feriado e vem antes de 'agenda cheia'", () => {
    const r = explainNoSlots({ ...base, schedule: schedule({ exceptions: [{ day: "2026-11-10", kind: "fechado", label: "Recesso", open: null, close: null, bookFrom: null, bookUntil: null }] }) });
    expect(r).toMatchObject({ code: "data_fechada", message: expect.stringMatching(/fechada em 10\/11 \(Recesso\)/) });
  });
  it("dia sem atendimento descreve a semana inteira com os horários de cada dia", () => {
    const r = explainNoSlots({ ...base, day: "2026-11-15", schedule: schedule({ weekly: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isOpen: true, open: "09:00", close: "18:00", bookFrom: null, bookUntil: null })).concat([{ weekday: 6, isOpen: true, open: "08:00", close: "13:00", bookFrom: null, bookUntil: null }]) }) });
    expect(r.code).toBe("dia_fechado");
    expect(r.message).toMatch(/domingo.*Seg a Sex, 09:00 às 18:00 · Sáb, 08:00 às 13:00/);
  });
  it("serviço maior que a janela do dia, mesmo cabendo no funcionamento", () => {
    const r = explainNoSlots({ ...base, durationMin: 120, schedule: schedule({ weekly: [{ weekday: 2, isOpen: true, open: "05:00", close: "23:00", bookFrom: "08:00", bookUntil: "09:00" }] }) });
    expect(r).toMatchObject({ code: "servico_maior", message: expect.stringMatching(/08:00 às 09:00/) });
  });
  it("antecedência usa a janela do dia: hoje, depois do fim da janela, não restam horários", () => {
    // Segunda 15:00 (Brasília); janela de segunda vai até 16:00 e a antecedência é de 2 h.
    const r = explainNoSlots({ ...base, day: "2026-11-09", nowMs: Date.parse("2026-11-09T18:00:00Z"), schedule: schedule({ weekly: [{ weekday: 1, isOpen: true, open: "08:00", close: "22:00", bookFrom: "09:00", bookUntil: "16:00" }] }) });
    expect(r.code).toBe("antecedencia");
  });
});
