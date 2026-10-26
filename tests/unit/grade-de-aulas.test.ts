// Pacote B, fatia 3: a grade de aulas (dias e horários de cada modalidade): formatação, trava de confirmação velha, respostas da Naya (sem IA e com IA) e o seletor de dias.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DaysPicker } from "@/components/modalidades-client";
import { type Brain, knowledgeChunks } from "@/lib/brain-data";
import { daysSince, describeSessions, describeWeek, fmtTime, isStale, parseTimes, STALE_NOTE } from "@/lib/class-schedule";
import { decideReply, type Knowledge, type ReplySettings } from "@/lib/reply";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

const S = (weekday: number, start: string, end: string) => ({ weekday, start, end });

describe("formatação", () => {
  it("hora: sem minutos quando zero, com minutos quando existem; aceita o formato do banco", () => {
    expect(fmtTime("18:00:00")).toBe("18h");
    expect(fmtTime("07:30")).toBe("7h30");
    expect(fmtTime("09:05:00")).toBe("9h05");
  });
  it("uma modalidade: dias com o mesmo horário se juntam, na ordem da semana (segunda primeiro, domingo por último)", () => {
    expect(describeSessions([S(5, "18:00", "19:00"), S(1, "18:00", "19:00"), S(3, "18:00", "19:00"), S(6, "09:00", "10:00")])).toBe("segunda, quarta e sexta, 18h às 19h · sábado, 9h às 10h");
    expect(describeSessions([S(0, "10:00", "11:00"), S(1, "07:00", "08:00")])).toBe("segunda, 7h às 8h · domingo, 10h às 11h");
    expect(describeSessions([S(2, "07:00", "08:00"), S(2, "19:00", "20:00")])).toBe("terça, 7h às 8h · terça, 19h às 20h");
  });
  it("a semana inteira, dia a dia, com as aulas por horário; dia sem aula não aparece", () => {
    const t = describeWeek([{ name: "Spinning", sessions: [S(1, "18:00", "19:00"), S(3, "07:00", "08:00")] }, { name: "Pilates", sessions: [S(1, "07:00", "08:00")] }]);
    expect(t).toBe("Segunda: 7h Pilates, 18h Spinning\nQuarta: 7h Spinning");
  });
  it("valida a entrada: horas no formato HH:MM e fim depois do início", () => {
    expect(parseTimes("07:00", "08:00")).toEqual({ ok: true, start: "07:00", end: "08:00" });
    for (const [a, b] of [["", "08:00"], ["07:00", ""], ["25:00", "26:00"], ["7:00", "8:00"], ["08:00", "08:00"], ["09:00", "08:00"]] as const) expect(parseTimes(a, b), `${a}-${b}`).toMatchObject({ ok: false });
  });
});

describe("confirmação da grade", () => {
  const agora = new Date("2026-10-26T12:00:00Z");
  it("nunca confirmada ou com mais de 30 dias é velha; recente não", () => {
    expect(isStale(null, agora)).toBe(true);
    expect(isStale("2026-09-20T12:00:00Z", agora)).toBe(true); // 36 dias
    expect(isStale("2026-09-26T12:00:00Z", agora)).toBe(false); // 30 dias
    expect(isStale("2026-10-20T12:00:00Z", agora)).toBe(false);
    expect(isStale("lixo", agora)).toBe(true);
  });
  it("conta os dias desde a confirmação", () => {
    expect(daysSince("2026-10-20T12:00:00Z", agora)).toBe(6);
    expect(daysSince("2026-10-26T11:00:00Z", agora)).toBe(0);
  });
});

describe("a Naya responde a grade (sem IA)", () => {
  const settings: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: [], greeting: null, aiAvailable: false };
  const k = (over: Partial<Knowledge> = {}): Knowledge => ({
    company: "Empresa Exemplo", assistant: "Naya", topics: {}, faqs: [], offerings: [], bookingUrl: null,
    modalities: [
      { name: "Spinning / Ciclismo indoor", aliases: ["Spinning"], what_is: "Aula coletiva em bicicletas ergométricas.", purpose: "Trabalhar o condicionamento.", benefits: "Costuma ajudar na resistência.", care_note: null, sessions: [S(1, "18:00", "19:00"), S(3, "18:00", "19:00"), S(6, "09:00", "10:00")] },
      { name: "Pilates", aliases: [], what_is: "Método de baixo impacto.", purpose: null, benefits: null, care_note: null, sessions: [] },
    ],
    ...over,
  });
  it("'que dias e horas tem spinning?' responde só a grade dele, em vez do horário de funcionamento", () => {
    const r = decideReply("que dias e horas tem spinning?", [], k({ hoursText: "Segunda a sexta, 6h às 22h" }), settings);
    expect(r).toMatchObject({ layer: "dados", source: "Grade de aulas: Spinning / Ciclismo indoor" });
    expect(r.text).toBe("Spinning / Ciclismo indoor: segunda e quarta, 18h às 19h · sábado, 9h às 10h.");
  });
  it("'o que é spinning?' traz a descrição e, no fim, os dias e horários", () => {
    const r = decideReply("o que é spinning?", [], k(), settings);
    expect(r.text).toContain("Aula coletiva em bicicletas ergométricas.");
    expect(r.text).toContain("Dias e horários: segunda e quarta, 18h às 19h · sábado, 9h às 10h.");
  });
  it("'bom dia' não é pergunta de dia: 'bom dia, o que é spinning?' traz a descrição", () => {
    const r = decideReply("bom dia, o que é spinning?", [], k(), settings);
    expect(r.source).toBe("Modalidades: Spinning / Ciclismo indoor");
    expect(r.text).toContain("Aula coletiva em bicicletas ergométricas.");
  });
  it("modalidade sem horários cadastrados não inventa: a descrição vem sem 'Dias e horários'", () => {
    const r = decideReply("o que é pilates?", [], k(), settings);
    expect(r.text).toContain("Método de baixo impacto.");
    expect(r.text).not.toContain("Dias e horários");
  });
  it("'qual a grade de aulas?' lista a semana (só as modalidades com horário)", () => {
    const r = decideReply("qual a grade de aulas?", [], k(), settings);
    expect(r).toMatchObject({ layer: "dados", source: "Modalidades" });
    expect(r.text).toBe("Nossa grade de aulas:\nSegunda: 18h Spinning / Ciclismo indoor\nQuarta: 18h Spinning / Ciclismo indoor\nSábado: 9h Spinning / Ciclismo indoor");
  });
  it("com a grade velha, acrescenta o aviso de confirmar na recepção; com ela confirmada, não", () => {
    expect(decideReply("que dias tem spinning?", [], k({ classesStale: true }), settings).text).toContain(STALE_NOTE);
    expect(decideReply("que dias tem spinning?", [], k({ classesStale: false }), settings).text).not.toContain(STALE_NOTE);
    expect(decideReply("qual a grade?", [], k({ classesStale: true }), settings).text).toContain(STALE_NOTE);
  });
  it("horário de funcionamento continua respondido pelo quadro quando não se cita modalidade", () => {
    expect(decideReply("que horas vocês abrem?", [], k({ hoursText: "Segunda a sexta, 6h às 22h" }), settings).source).toBe("Quadro de horários");
  });
  it("sem nenhuma aula cadastrada, 'qual a grade?' só lista os nomes, como antes", () => {
    const kk = k({ modalities: [{ name: "Pilates", aliases: [], what_is: "x", purpose: null, benefits: null, care_note: null, sessions: [] }] });
    expect(decideReply("qual a grade de aulas?", [], kk, settings).text).toContain("Nossas modalidades:");
  });
});

describe("a Naya com IA vê a grade", () => {
  const brain = { answers: new Map(), faqs: [], documents: [], offerings: [], professionals: [], log: [], pending: [] } as unknown as Brain;
  const mods = [
    { name: "Spinning", what_is: "Aula em bicicletas.", purpose: null, benefits: null, care_note: null, sessions: [S(1, "18:00", "19:00")] },
    { name: "Pilates", what_is: "Baixo impacto.", purpose: null, benefits: null, care_note: null, sessions: [] },
  ];
  it("um trecho 'Grade de aulas' datado, só com as modalidades que têm horário, e a instrução de usar só aqueles dias", () => {
    const c = knowledgeChunks(brain, undefined, mods, { confirmedAt: "2026-10-20T10:00:00Z", stale: false });
    const g = c.find((x) => x.title.startsWith("Grade de aulas"))!;
    expect(g.title).toBe("Grade de aulas (confirmada em 20/10/2026)");
    expect(g.text).toContain("- Spinning: segunda, 18h às 19h");
    expect(g.text).not.toContain("Pilates");
    expect(g.text).toContain("Use só estes dias e horários");
    expect(g.text).not.toContain(STALE_NOTE);
  });
  it("grade velha ou nunca confirmada: o trecho manda avisar para confirmar na recepção", () => {
    const c = knowledgeChunks(brain, undefined, mods, { confirmedAt: null, stale: true });
    const g = c.find((x) => x.title.startsWith("Grade de aulas"))!;
    expect(g.title).toBe("Grade de aulas (sem confirmação)");
    expect(g.text).toContain(STALE_NOTE);
  });
  it("sem nenhum horário, não há trecho de grade (tudo como antes)", () => {
    expect(knowledgeChunks(brain, undefined, [{ ...mods[1] }]).some((x) => x.title.startsWith("Grade"))).toBe(false);
  });
});

describe("seletor de dias", () => {
  it("sete dias da semana, começando na segunda, com os atalhos de segunda a sexta, fim de semana, todos e limpar", () => {
    const h = renderToStaticMarkup(createElement(DaysPicker, { idPrefix: "m1" }));
    expect((h.match(/name="day"/g) ?? []).length).toBe(7);
    expect(h.indexOf("Seg")).toBeLessThan(h.indexOf("Dom"));
    for (const t of ["Segunda a sexta", "Fim de semana", "Todos", "Limpar"]) expect(h).toContain(`>${t}<`);
  });
});
