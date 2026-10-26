// Fatia 1 do Pacote B: o quadro de horários por dia vira o horário que a Naya informa (docs/DESENHO_PACOTE_B_DADOS_VIVOS.md, 4.1). Sem quadro, nada muda.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WeeklyHoursCard } from "@/components/agenda-horarios";
import { knowledgeChunks, type Brain } from "@/lib/brain-data";
import { decideReply, hasTimes, menuKeys, type Knowledge, type ReplySettings } from "@/lib/reply";
import { describeOpening, type ExceptionRow, type Schedule, type WeeklyRow } from "@/lib/schedule-rules";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/app/c/[slug]/configuracoes/actions", () => ({ addNationalHolidays: () => undefined, clearWeeklyHours: () => undefined, deleteException: () => undefined, saveException: () => undefined, saveWeeklyHours: () => undefined }));

const row = (weekday: number, open: string, close: string, isOpen = true): WeeklyRow => ({ weekday, isOpen, open, close, bookFrom: null, bookUntil: null });
const semana = (extra: WeeklyRow[] = []): WeeklyRow[] => [...[1, 2, 3, 4, 5].map((d) => row(d, "06:00", "22:00")), row(6, "08:00", "14:00"), row(0, "00:00", "00:00", false), ...extra];
const sched = (weekly: WeeklyRow[], exceptions: ExceptionRow[] = []): Schedule => ({ uniform: { days: [], open: "00:00", close: "00:00" }, weekly, exceptions });

describe("describeOpening", () => {
  it("agrupa dias seguidos com o mesmo horário, em português corrido, e diz os dias fechados", () => {
    expect(describeOpening(sched(semana()))).toBe("Segunda a sexta, 6h às 22h · Sábado, 8h às 14h · Domingo, fechado");
  });
  it("dois dias seguidos iguais viram 'X e Y'; minutos aparecem só quando existem", () => {
    const w = [row(1, "08:30", "20:00"), row(2, "08:30", "20:00"), row(3, "00:00", "00:00", false), row(4, "00:00", "00:00", false), row(5, "00:00", "00:00", false), row(6, "00:00", "00:00", false), row(0, "00:00", "00:00", false)];
    expect(describeOpening(sched(w))).toBe("Segunda e terça, 8h30 às 20h · Quarta a domingo, fechado");
  });
  it("sem horários por dia cadastrados devolve null: o horário único é padrão que ninguém confirmou, e a Naya não afirma o que não foi informado", () => {
    expect(describeOpening({ uniform: { days: [1, 2, 3], open: "09:00", close: "18:00" }, weekly: [], exceptions: [] })).toBeNull();
  });
  it("datas especiais dos próximos dias entram no fim; as passadas e as muito distantes, não", () => {
    const ex: ExceptionRow[] = [
      { day: "2026-11-02", kind: "fechado", label: "Finados", open: null, close: null, bookFrom: null, bookUntil: null },
      { day: "2026-11-07", kind: "horario_especial", label: null, open: "09:00", close: "12:00", bookFrom: null, bookUntil: null },
      { day: "2026-10-01", kind: "fechado", label: "Antigo", open: null, close: null, bookFrom: null, bookUntil: null },
      { day: "2026-12-25", kind: "fechado", label: "Natal", open: null, close: null, bookFrom: null, bookUntil: null },
    ];
    const t = describeOpening(sched(semana(), ex), { today: "2026-10-30" })!;
    expect(t).toContain("Em 02/11 (finados): fechado");
    expect(t).toContain("Em 07/11: 9h às 12h");
    expect(t).not.toContain("Antigo");
    expect(t).not.toContain("Natal");
  });
});

describe("a Naya responde o horário pelo quadro", () => {
  const settings: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: [], greeting: null, aiAvailable: false };
  const k = (over: Partial<Knowledge> = {}): Knowledge => ({ company: "Academia Exemplo", assistant: "Naya", topics: {}, faqs: [], offerings: [], bookingUrl: null, ...over });
  const QUADRO = "Segunda a sexta, 6h às 22h · Sábado, 8h às 14h · Domingo, fechado";

  it("com quadro, 'que horas abre?' responde o quadro (dados da empresa), e o texto livre com horas diferentes NÃO é anexado", () => {
    const r = decideReply("que horas vocês abrem?", [], k({ hoursText: QUADRO, topics: { horarios: "Abrimos das 7h às 21h todos os dias" } }), settings);
    expect(r).toMatchObject({ layer: "dados", text: QUADRO, source: "Quadro de horários" });
    expect(r.text).not.toContain("7h");
  });
  it("texto livre sem horas (ex.: observação do almoço) é anexado ao quadro", () => {
    const r = decideReply("qual o horário de funcionamento?", [], k({ hoursText: QUADRO, topics: { horarios: "Fechamos para o almoço, volte depois." } }), settings);
    expect(r.text).toBe(`${QUADRO}\n\nFechamos para o almoço, volte depois.`);
  });
  it("sem quadro, tudo como antes: responde o texto livre do Cérebro", () => {
    const r = decideReply("que horas abre?", [], k({ topics: { horarios: "Das 6h às 22h" } }), settings);
    expect(r).toMatchObject({ layer: "cerebro", text: "Das 6h às 22h", source: "Cérebro: Horário de funcionamento" });
  });
  it("sem quadro e sem texto, o horário não é inventado: segue o fluxo normal", () => {
    const r = decideReply("que horas abre?", [], k(), settings);
    expect(r.layer).toBe("menu"); // sem dado nenhum, oferece o menu e não afirma horário
    expect(r.text).not.toMatch(/\bàs\b/);
  });
  it("opção 'endereço e horário' do menu usa o quadro e mantém o endereço", () => {
    const r = decideReply("1", [{ from: "naya", text: "menu", menu: ["endereco"] }], k({ hoursText: QUADRO, topics: { endereco: "Rua A, 10" } }), settings);
    expect(r.text).toBe(`📍 Rua A, 10\n\n🕘 ${QUADRO}`);
    expect(menuKeys(k(), { ...settings, options: ["endereco"] })).toEqual(["endereco"]);
  });
  it("hasTimes reconhece horas escritas de vários jeitos", () => {
    for (const t of ["das 6h às 22h", "abre 08:30", "9 horas", "6 h"]) expect(hasTimes(t), t).toBe(true);
    for (const t of ["fechamos para o almoço", "segunda a sexta", "desde 2010"]) expect(hasTimes(t), t).toBe(false);
  });
});

describe("a Naya com IA vê o quadro oficial", () => {
  const brain = (answers: Record<string, string>): Brain => ({
    answers: new Map(Object.entries(answers).map(([key, answer]) => [key, { id: key, key, answer, updated_at: "2026-10-24" }])),
    faqs: [], documents: [], offerings: [], professionals: [], log: [], pending: [],
  } as never);
  const QUADRO = "Segunda a sexta, 6h às 22h";
  it("o quadro vira o primeiro trecho, datado, e diz que vale em caso de diferença", () => {
    const c = knowledgeChunks(brain({}), { text: QUADRO, updatedAt: "2026-10-26T10:00:00Z" });
    expect(c[0].title).toBe("Horário de funcionamento (quadro oficial, atualizado em 26/10/2026)");
    expect(c[0].text).toContain(QUADRO);
    expect(c[0].text).toContain("vale este quadro");
  });
  it("texto livre com outro horário sai dos trechos (a IA não vê dois horários); sem horas, fica", () => {
    expect(knowledgeChunks(brain({ horarios: "Das 7h às 21h" }), { text: QUADRO }).map((x) => x.text).join("|")).not.toContain("7h");
    expect(knowledgeChunks(brain({ horarios: "Fechamos para o almoço" }), { text: QUADRO }).some((x) => x.text === "Fechamos para o almoço")).toBe(true);
  });
  it("sem quadro, os trechos ficam exatamente como antes", () => {
    const c = knowledgeChunks(brain({ horarios: "Das 7h às 21h" }));
    expect(c).toEqual([{ title: "A empresa · Horário de funcionamento", text: "Das 7h às 21h" }]);
  });
});

describe("tela do quadro de horários", () => {
  const html = (weekly: WeeklyRow[]) => renderToStaticMarkup(createElement(WeeklyHoursCard, { slug: "academia-exemplo", weekly, uniform: { days: [1, 2, 3, 4, 5, 6], open: "09:00", close: "18:00" }, exceptions: [], today: "2026-10-26" }));
  it("com quadro salvo, mostra exatamente o que a Naya responde", () => {
    expect(html(semana())).toContain("A Naya responde:");
    expect(html(semana())).toContain("Segunda a sexta, 6h às 22h");
  });
  it("sem quadro, avisa que a Naya só usa o texto do Cérebro e não inventa horário", () => {
    expect(html([])).toContain("ela não inventa horário");
    expect(html([])).not.toContain("A Naya responde:");
  });
  it("tem a ferramenta de copiar horário e a janela de agendamento fica recolhida, sem perder os campos", () => {
    const h = html(semana());
    expect(h).toContain("Copiar o horário de");
    expect(h).toContain('id="quadro-horarios"');
    expect(h).toContain("Janela de agendamento (opcional)");
    for (const n of ["open_1", "from_1", "to_1", "bfrom_1", "buntil_1", "open_0", "buntil_0"]) expect(h, n).toContain(`name="${n}"`);
  });
  it("avisa que o horário também define o envio de lembretes e pesquisas", () => {
    expect(html(semana())).toContain("lembretes e pesquisas automáticas");
  });
});
