import { describe, expect, it } from "vitest";
import { automationSurveyGate } from "@/lib/survey-rules";

const NOW = new Date("2026-12-01T12:00:00Z");
const ativa = { status: "ativa", expires_at: null, max_responses: null };

describe("automationSurveyGate: a automação de NPS só envia pesquisa que está aberta", () => {
  it("pesquisa ativa, sem prazo nem limite: pode enviar", () => {
    expect(automationSurveyGate(ativa, 10, NOW)).toEqual({ ok: true });
  });
  it("pesquisa que não existe mais: pula com motivo", () => {
    expect(automationSurveyGate(null, 0, NOW)).toEqual({ ok: false, reason: "A pesquisa escolhida não existe mais." });
  });
  it("rascunho, encerrada e arquivada: pula, dizendo qual", () => {
    expect(automationSurveyGate({ ...ativa, status: "rascunho" }, 0, NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/rascunho/) });
    for (const status of ["encerrada", "arquivada"]) expect(automationSurveyGate({ ...ativa, status }, 0, NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/não está ativa/) });
  });
  it("prazo vencido e limite de respostas atingido: pula", () => {
    expect(automationSurveyGate({ ...ativa, expires_at: "2026-11-30T00:00:00Z" }, 0, NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/prazo/) });
    expect(automationSurveyGate({ ...ativa, max_responses: 5 }, 5, NOW)).toMatchObject({ ok: false, reason: expect.stringMatching(/limite/) });
    expect(automationSurveyGate({ ...ativa, max_responses: 5 }, 4, NOW)).toEqual({ ok: true });
  });
});
