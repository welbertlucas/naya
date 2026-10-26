// Onboarding Inteligente, Pacote A: o que fazer com o texto digitado quando um salvamento é recusado ou parcial (src/lib/onboarding-draft.ts). O componente de cliente só aplica o plano.
import { describe, expect, it } from "vitest";
import { parseDraft, planDraft } from "@/lib/onboarding-draft";

describe("planDraft", () => {
  it("devolve ao campo o texto que o servidor não gravou", () => {
    expect(planDraft({ A02: "Meu texto novo" }, { A02: "Texto antigo" }, [])).toEqual({ restore: { A02: "Meu texto novo" }, beside: {} });
  });
  it("se houve conflito, NÃO troca o texto atual: mostra a versão da pessoa ao lado", () => {
    expect(planDraft({ A02: "Minha versão" }, { A02: "Versão que mudou no servidor" }, ["A02"])).toEqual({ restore: {}, beside: { A02: "Minha versão" } });
  });
  it("campo que foi salvo (igual ao do servidor) não precisa de recuperação", () => {
    expect(planDraft({ A01: "Academia X", A02: "Outro" }, { A01: "Academia X", A02: "Antigo" }, [])).toEqual({ restore: { A02: "Outro" }, beside: {} });
  });
  it("mistura: o conflitado vai ao lado e o recusado por outro motivo volta ao campo", () => {
    expect(planDraft({ A01: "ok", A02: "minha" }, { A01: "", A02: "do servidor" }, ["A02"])).toEqual({ restore: { A01: "ok" }, beside: { A02: "minha" } });
  });
  it("ignora rascunho vazio e campo que não existe mais na página", () => {
    expect(planDraft({ A01: "   ", Z99: "x" }, { A01: "a" }, [])).toEqual({ restore: {}, beside: {} });
  });
});

describe("parseDraft", () => {
  it("lê o que o navegador guardou, com desconfiança", () => {
    expect(parseDraft('{"A02":"texto"}')).toEqual({ A02: "texto" });
    expect(parseDraft(null)).toEqual({});
    expect(parseDraft("não é json")).toEqual({});
    expect(parseDraft("[1,2]")).toEqual({});
    expect(parseDraft('{"A02":5,"bad key!":"x","P01":"ok"}')).toEqual({ P01: "ok" });
    expect(parseDraft(JSON.stringify({ A02: "x".repeat(5000) })).A02).toHaveLength(3000);
  });
});
