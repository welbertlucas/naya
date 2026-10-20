// Horários por dia da semana, janela de agendamento, datas especiais e feriados nacionais (funções puras).
import { describe, expect, it } from "vitest";
import { businessSummary, describeWeek, nationalHolidays, outsideRule, parseExceptionForm, parseWeeklyForm, ruleFor, uniformSchedule, weekRules, type ExceptionRow, type Schedule, type WeeklyRow } from "@/lib/schedule-rules";

const row = (weekday: number, over: Partial<WeeklyRow> = {}): WeeklyRow => ({ weekday, isOpen: true, open: "09:00", close: "18:00", bookFrom: null, bookUntil: null, ...over });
const ex = (day: string, over: Partial<ExceptionRow> = {}): ExceptionRow => ({ day, kind: "fechado", label: null, open: null, close: null, bookFrom: null, bookUntil: null, ...over });
const base: Schedule = uniformSchedule([1, 2, 3, 4, 5], "09:00", "18:00");
// Datas: 2026-11-09 segunda, 10 terça, 14 sábado, 15 domingo.

describe("ruleFor: horário único (sem horários por dia)", () => {
  it("dia atendido usa o horário único; funcionamento e agendamento coincidem", () => {
    expect(ruleFor(base, "2026-11-10")).toMatchObject({ isOpen: true, bookable: true, open: "09:00", close: "18:00", bookFrom: "09:00", bookUntil: "18:00", source: "padrao" });
  });
  it("dia fora dos dias de atendimento fica fechado", () => {
    expect(ruleFor(base, "2026-11-15")).toMatchObject({ isOpen: false, bookable: false, closedReason: "dia_sem_atendimento" });
  });
});

describe("ruleFor: horários por dia", () => {
  const week: Schedule = { ...base, weekly: [row(1), row(2), row(3), row(4), row(5), row(6, { open: "08:00", close: "13:00" }), row(0, { isOpen: false })] };
  it("cada dia da semana tem o seu horário", () => {
    expect(ruleFor(week, "2026-11-14")).toMatchObject({ isOpen: true, open: "08:00", close: "13:00", source: "semana" });
    expect(ruleFor(week, "2026-11-10")).toMatchObject({ open: "09:00", close: "18:00" });
  });
  it("domingo marcado como fechado e dia sem linha também ficam fechados (não caem no horário único)", () => {
    expect(ruleFor(week, "2026-11-15")).toMatchObject({ isOpen: false, closedReason: "dia_sem_atendimento", source: "semana" });
    const partial: Schedule = { ...base, weekly: [row(1)] };
    expect(ruleFor(partial, "2026-11-10").isOpen).toBe(false);
  });
  it("funcionamento 05:00-23:00 com agendamento só das 08:00 às 20:00", () => {
    const gym: Schedule = { ...base, weekly: [row(2, { open: "05:00", close: "23:00", bookFrom: "08:00", bookUntil: "20:00" })] };
    expect(ruleFor(gym, "2026-11-10")).toMatchObject({ open: "05:00", close: "23:00", bookFrom: "08:00", bookUntil: "20:00", bookable: true });
  });
  it("sem janela própria, o agendamento segue o funcionamento", () => {
    expect(ruleFor(week, "2026-11-14")).toMatchObject({ bookFrom: "08:00", bookUntil: "13:00" });
  });
  it("aceita horários com segundos vindos do banco", () => {
    const db: Schedule = { ...base, weekly: [row(2, { open: "09:00:00", close: "18:00:00", bookFrom: "10:00:00", bookUntil: "12:00:00" })] };
    expect(ruleFor(db, "2026-11-10")).toMatchObject({ open: "09:00", bookFrom: "10:00", bookUntil: "12:00" });
  });
});

describe("ruleFor: datas especiais", () => {
  it("feriado fechado vence o horário da semana e do padrão, e guarda o nome", () => {
    const s: Schedule = { ...base, exceptions: [ex("2026-11-10", { label: "Recesso" })] };
    expect(ruleFor(s, "2026-11-10")).toMatchObject({ isOpen: false, bookable: false, closedReason: "data_fechada", label: "Recesso", source: "data_especial" });
    expect(ruleFor(s, "2026-11-11").isOpen).toBe(true); // só aquela data
  });
  it("horário especial vence o da semana, inclusive num dia que normalmente não atende", () => {
    const s: Schedule = { ...base, exceptions: [ex("2026-11-15", { kind: "horario_especial", open: "10:00", close: "14:00", label: "Feira" })] };
    expect(ruleFor(s, "2026-11-15")).toMatchObject({ isOpen: true, bookable: true, open: "10:00", close: "14:00", label: "Feira" });
    expect(ruleFor(s, "2026-11-22").isOpen).toBe(false);
  });
  it("horário especial incompleto é tratado como fechado (nunca abre por engano)", () => {
    const s: Schedule = { ...base, exceptions: [ex("2026-11-10", { kind: "horario_especial", open: null, close: null })] };
    expect(ruleFor(s, "2026-11-10").isOpen).toBe(false);
  });
});

describe("resumos", () => {
  const week: Schedule = { ...base, weekly: [row(1), row(2), row(3), row(4), row(5), row(6, { open: "08:00", close: "13:00" }), row(0, { isOpen: false })] };
  it("weekRules devolve os 7 dias, de domingo a sábado", () => {
    expect(weekRules(week).map((r) => r.isOpen)).toEqual([false, true, true, true, true, true, true]);
  });
  it("describeWeek junta dias seguidos com o mesmo horário", () => {
    expect(describeWeek(week)).toBe("Seg a Sex, 09:00 às 18:00 · Sáb, 08:00 às 13:00");
    expect(describeWeek(base)).toBe("Seg a Sex, 09:00 às 18:00");
    expect(describeWeek(uniformSchedule([1, 3], "09:00", "18:00"))).toBe("Seg, 09:00 às 18:00 · Qua, 09:00 às 18:00");
  });
  it("businessSummary resume o funcionamento para client_settings: dias abertos e o menor e o maior horário", () => {
    expect(businessSummary(week.weekly)).toEqual({ days: [1, 2, 3, 4, 5, 6], open: "08:00", close: "18:00" });
    expect(businessSummary([row(2, { open: "05:00", close: "23:00", bookFrom: "08:00", bookUntil: "20:00" })])).toEqual({ days: [2], open: "05:00", close: "23:00" });
    expect(businessSummary([row(0, { isOpen: false })])).toBeNull();
  });
});

describe("outsideRule (aviso de horário digitado, nunca bloqueio)", () => {
  const gym: Schedule = { ...base, weekly: [row(2, { open: "05:00", close: "23:00", bookFrom: "08:00", bookUntil: "20:00" })], exceptions: [ex("2026-11-17", { label: "Feriado municipal" })] };
  const rule = (day: string) => ruleFor(gym, day);
  it("dentro da janela de agendamento: sem aviso", () => {
    expect(outsideRule(rule("2026-11-10"), "2026-11-10", "08:00", 60)).toBeNull();
  });
  it("dentro do funcionamento mas fora da janela: avisa que não é horário de agendamento", () => {
    expect(outsideRule(rule("2026-11-10"), "2026-11-10", "06:00", 60)).toMatch(/dentro do funcionamento, mas fora do horário de agendamento \(08:00 às 20:00\)/);
    expect(outsideRule(rule("2026-11-10"), "2026-11-10", "21:00", 30)).toMatch(/fora do horário de agendamento/);
  });
  it("fora do funcionamento: avisa o expediente", () => {
    expect(outsideRule(rule("2026-11-10"), "2026-11-10", "03:00", 30)).toMatch(/fora do expediente \(05:00 às 23:00\)/);
  });
  it("termina depois do fim do agendamento", () => {
    expect(outsideRule(rule("2026-11-10"), "2026-11-10", "19:30", 60)).toMatch(/termina depois do fim do agendamento \(20:00\)/);
  });
  it("data fechada cita o nome; dia da semana sem atendimento cita o dia", () => {
    expect(outsideRule(rule("2026-11-17"), "2026-11-17", "10:00", 30)).toMatch(/fechada em 17\/11 \(Feriado municipal\)/);
    expect(outsideRule(rule("2026-11-09"), "2026-11-09", "10:00", 30)).toMatch(/não atende nesse dia da semana \(segunda-feira\)/);
  });
  it("sem data ou hora completas não avisa", () => {
    expect(outsideRule(rule("2026-11-10"), "2026-11-10", "", 30)).toBeNull();
  });
});

describe("feriados nacionais", () => {
  const byLabel = (y: number) => Object.fromEntries(nationalHolidays(y).map((h) => [h.label, h]));
  it("datas fixas", () => {
    const h = byLabel(2026);
    expect(h["Natal"].day).toBe("2026-12-25");
    expect(h["Tiradentes"].day).toBe("2026-04-21");
    expect(h["Consciência Negra"].day).toBe("2026-11-20");
    expect(h["Independência do Brasil"].day).toBe("2026-09-07");
  });
  it("feriados móveis a partir da Páscoa (2026: 5 de abril; 2027: 28 de março; 2024: 31 de março)", () => {
    expect(byLabel(2026)["Sexta-feira Santa"].day).toBe("2026-04-03");
    expect(byLabel(2026)["Corpus Christi (ponto facultativo)"].day).toBe("2026-06-04");
    expect(byLabel(2026)["Carnaval (terça, ponto facultativo)"].day).toBe("2026-02-17");
    expect(byLabel(2027)["Sexta-feira Santa"].day).toBe("2027-03-26");
    expect(byLabel(2024)["Sexta-feira Santa"].day).toBe("2024-03-29");
  });
  it("pontos facultativos vêm marcados como opcionais; feriados de verdade, não", () => {
    const h = byLabel(2026);
    expect(h["Natal"].optional).toBe(false);
    expect(h["Sexta-feira Santa"].optional).toBe(false);
    expect(h["Corpus Christi (ponto facultativo)"].optional).toBe(true);
  });
  it("ordenados por data e sem repetir dia", () => {
    const days = nationalHolidays(2026).map((h) => h.day);
    expect([...days].sort()).toEqual(days);
    expect(new Set(days).size).toBe(days.length);
  });
});

const form = (fields: Record<string, string>) => (k: string) => fields[k] ?? "";
const weekdays = (over: Record<string, string> = {}) => ({ ...Object.fromEntries([1, 2, 3, 4, 5].flatMap((i) => [[`open_${i}`, "on"], [`from_${i}`, "09:00"], [`to_${i}`, "18:00"]])), ...over });

describe("parseWeeklyForm", () => {
  it("lê os 7 dias: marcados abertos, os demais fechados", () => {
    const r = parseWeeklyForm(form(weekdays({ open_6: "on", from_6: "08:00", to_6: "13:00" })));
    if (!("rows" in r)) throw new Error(r.error);
    expect(r.rows.map((x) => x.isOpen)).toEqual([false, true, true, true, true, true, true]);
    expect(r.rows[6]).toMatchObject({ open: "08:00", close: "13:00", bookFrom: null, bookUntil: null });
  });
  it("janela de agendamento dentro do funcionamento", () => {
    const r = parseWeeklyForm(form(weekdays({ from_2: "05:00", to_2: "23:00", bfrom_2: "08:00", buntil_2: "20:00" })));
    if (!("rows" in r)) throw new Error(r.error);
    expect(r.rows[2]).toMatchObject({ open: "05:00", close: "23:00", bookFrom: "08:00", bookUntil: "20:00" });
  });
  it("recusa janela fora do funcionamento, pela metade ou invertida", () => {
    expect(parseWeeklyForm(form(weekdays({ bfrom_2: "07:00", buntil_2: "19:00" })))).toMatchObject({ error: expect.stringMatching(/Terça-feira.*dentro do horário de funcionamento/) });
    expect(parseWeeklyForm(form(weekdays({ bfrom_2: "10:00" })))).toMatchObject({ error: expect.stringMatching(/início e o fim/) });
    expect(parseWeeklyForm(form(weekdays({ bfrom_2: "15:00", buntil_2: "14:00" })))).toMatchObject({ error: expect.stringMatching(/fim do agendamento/) });
  });
  it("recusa horário inválido, fechamento antes da abertura e semana toda fechada", () => {
    expect(parseWeeklyForm(form(weekdays({ from_3: "25:00" })))).toMatchObject({ error: expect.stringMatching(/Quarta-feira: informe/) });
    expect(parseWeeklyForm(form(weekdays({ to_3: "08:00" })))).toMatchObject({ error: expect.stringMatching(/Quarta-feira: o fechamento/) });
    expect(parseWeeklyForm(form({}))).toMatchObject({ error: expect.stringMatching(/ao menos um dia/) });
  });
  it("o resultado vira regra: funcionamento e janela por dia", () => {
    const r = parseWeeklyForm(form(weekdays({ from_2: "05:00", to_2: "23:00", bfrom_2: "08:00", buntil_2: "20:00" })));
    if (!("rows" in r)) throw new Error(r.error);
    const s: Schedule = { ...base, weekly: r.rows };
    expect(ruleFor(s, "2026-11-10")).toMatchObject({ open: "05:00", bookFrom: "08:00", bookUntil: "20:00" });
    expect(ruleFor(s, "2026-11-15").isOpen).toBe(false);
  });
});

describe("parseExceptionForm", () => {
  it("fechado: só data e nome", () => {
    expect(parseExceptionForm(form({ day: "2026-12-25", kind: "fechado", label: " Natal " }))).toEqual({ row: { day: "2026-12-25", kind: "fechado", label: "Natal", open: null, close: null, bookFrom: null, bookUntil: null } });
  });
  it("horário especial exige abertura e fechamento válidos e janela dentro deles", () => {
    expect(parseExceptionForm(form({ day: "2026-12-24", kind: "horario_especial", from: "09:00", to: "13:00" }))).toMatchObject({ row: { open: "09:00", close: "13:00" } });
    expect(parseExceptionForm(form({ day: "2026-12-24", kind: "horario_especial", from: "09:00" }))).toMatchObject({ error: expect.stringMatching(/abertura e o fechamento/) });
    expect(parseExceptionForm(form({ day: "2026-12-24", kind: "horario_especial", from: "13:00", to: "09:00" }))).toMatchObject({ error: expect.stringMatching(/depois da abertura/) });
    expect(parseExceptionForm(form({ day: "2026-12-24", kind: "horario_especial", from: "09:00", to: "13:00", bfrom: "08:00", buntil: "12:00" }))).toMatchObject({ error: expect.stringMatching(/dentro do horário de funcionamento/) });
  });
  it("recusa data inexistente e tipo desconhecido; corta o nome em 80 caracteres", () => {
    expect(parseExceptionForm(form({ day: "2026-02-30", kind: "fechado" }))).toMatchObject({ error: expect.stringMatching(/data válida/) });
    expect(parseExceptionForm(form({ day: "amanhã", kind: "fechado" }))).toMatchObject({ error: expect.stringMatching(/data válida/) });
    expect(parseExceptionForm(form({ day: "2026-12-25", kind: "outro" }))).toMatchObject({ error: expect.stringMatching(/Escolha/) });
    const long = parseExceptionForm(form({ day: "2026-12-25", kind: "fechado", label: "x".repeat(200) }));
    expect("row" in long && long.row.label?.length).toBe(80);
  });
});
