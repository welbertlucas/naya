// Telas e números com a Agenda desligada: o que sai do Radar, dos relatórios e do resumo diário (regras puras).
import { describe, expect, it } from "vitest";
import { dailySummarySubject, renderDailySummaryEmail } from "@/lib/daily-summary-email";
import { AGENDA_TALK_REASONS, talkWithoutAgenda } from "@/lib/daily-summary-rules";
import { PIPELINE, pipelineFor, SMART_LISTS, smartListsFor } from "@/lib/radar";
import { AGENDA_SECTIONS, pickSections, SECTION_TEXT_SEM_AGENDA, SECTIONS, TEMPLATES } from "@/lib/report-builder";

describe("Radar sem a Agenda", () => {
  it("as listas que dependem de comparecimento, falta ou horário marcado saem; as outras ficam", () => {
    const keys = smartListsFor(true).map((l) => l.key);
    for (const k of ["sumiram", "faltaram", "pos_atendimento", "frequentes"]) expect(keys, k).not.toContain(k);
    for (const k of ["aniversarios", "sem_resposta", "quentes", "qualificados_parados", "nps_sem_resposta", "detratores", "promotores"]) expect(keys, k).toContain(k);
    expect(smartListsFor(false)).toBe(SMART_LISTS);
    expect(SMART_LISTS.filter((l) => l.agenda).map((l) => l.key).sort()).toEqual(["faltaram", "frequentes", "pos_atendimento", "sumiram"]);
  });
  it("sem a Agenda, a lista 'quentes' não fala de horário nem de agendar; com a Agenda o texto é o de sempre", () => {
    const q = smartListsFor(true).find((l) => l.key === "quentes")!;
    expect(`${q.title} ${q.why} ${q.template}`).not.toMatch(/hor[aá]rio|agend/i);
    expect(SMART_LISTS.find((l) => l.key === "quentes")!.title).toBe("Interessados para agendar");
  });
  it("sem a Agenda, 'qualificados parados' não fala de agendar nem de horários; com a Agenda o texto é o de sempre", () => {
    const q = smartListsFor(true).find((l) => l.key === "qualificados_parados")!;
    expect(`${q.title} ${q.why} ${q.template}`).not.toMatch(/hor[aá]rio|agend/i);
    expect(SMART_LISTS.find((l) => l.key === "qualificados_parados")!.title).toBe("Qualificados sem agendar");
  });
  it("sem a Agenda, as descrições das seções de relatório não citam agenda nem agendamentos", () => {
    for (const [k, text] of Object.entries(SECTION_TEXT_SEM_AGENDA)) expect(text, k).not.toMatch(/agend|compare/i);
  });
  it("o funil perde a etapa 'Agendados' e mantém as demais, na mesma ordem", () => {
    expect(pipelineFor(true).map(([k]) => k)).not.toContain("agendado");
    expect(pipelineFor(true).map(([k]) => k)).toEqual(Object.keys(PIPELINE).filter((k) => k !== "agendado"));
    expect(pipelineFor(false).map(([k]) => k)).toEqual(Object.keys(PIPELINE));
  });
});

describe("relatórios sem a Agenda", () => {
  it("a seção Agenda sai do que foi pedido e dos modelos; com a Agenda ligada nada muda", () => {
    expect(AGENDA_SECTIONS).toEqual(["agenda"]);
    expect(pickSections({ secoes: "resumo,agenda,nps" }, AGENDA_SECTIONS)).toEqual(["resumo", "nps"]);
    expect(pickSections({ secoes: "resumo,agenda,nps" })).toEqual(["resumo", "agenda", "nps"]);
    for (const t of TEMPLATES) {
      expect(pickSections({ modelo: t.key }, AGENDA_SECTIONS), t.key).not.toContain("agenda");
      expect(pickSections({ modelo: t.key }, AGENDA_SECTIONS).length, t.key).toBeGreaterThan(0);
    }
    expect(pickSections({ modelo: "completo" })).toEqual(SECTIONS.map((s) => s.key));
  });
  it("pedir só a Agenda sem a Agenda cai no modelo padrão, sem seção da Agenda", () => {
    const out = pickSections({ secoes: "agenda" }, AGENDA_SECTIONS);
    expect(out.length).toBeGreaterThan(0);
    expect(out).not.toContain("agenda");
  });
});

describe("resumo diário sem a Agenda", () => {
  const talk = [
    { reason: "insatisfeito", contact_name: "Ana", detail: "nota 3", contact_id: "1" },
    { reason: "confirmar", contact_name: "Bia", detail: "amanhã", contact_id: "2" },
    { reason: "faltou", contact_name: "Caio", detail: "ontem", contact_id: "3" },
    { reason: "sem_agendamento", contact_name: "Dani", detail: "3 dias", contact_id: "4" },
  ];
  it("só ficam os motivos que não vêm da Agenda", () => {
    expect([...AGENDA_TALK_REASONS].sort()).toEqual(["confirmar", "faltou", "sem_agendamento"]);
    expect(talkWithoutAgenda(talk).map((t) => t.reason)).toEqual(["insatisfeito"]);
  });
  const content = (agenda: boolean | undefined) => ({
    day: "2026-10-20", waiting: [], talk: [],
    summary: { conversations: 12, booked: 5, new_contacts: 3, ai_only_rate: 0.5 },
    ...(agenda === undefined ? {} : { agenda }),
  }) as never;
  it("o assunto e o e-mail trocam 'agendamentos' por 'contatos novos'", () => {
    expect(dailySummarySubject("Studio", content(true))).toBe("Ontem no Studio: 12 conversa(s), 5 agendamento(s)");
    expect(dailySummarySubject("Studio", content(false))).toBe("Ontem no Studio: 12 conversa(s), 3 contato(s) novo(s)");
    const on = renderDailySummaryEmail("Studio", "studio", content(true));
    const off = renderDailySummaryEmail("Studio", "studio", content(false));
    expect(on).toContain("Agendamentos");
    expect(off).not.toContain("Agendamentos");
    expect(off).toContain("Novos contatos");
    expect(off).toContain("Conversas");
    expect(off).toContain("Resolvidas só pela IA");
  });
  it("conteúdo antigo, sem o campo 'agenda', continua como era", () => {
    expect(dailySummarySubject("Studio", content(undefined))).toContain("agendamento(s)");
    expect(renderDailySummaryEmail("Studio", "studio", content(undefined))).toContain("Agendamentos");
  });
});
