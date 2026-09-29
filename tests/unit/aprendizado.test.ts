import { describe, expect, it } from "vitest";
import { looksLikeQuestion, sameQuestion } from "@/lib/learning-rules";
import { memoryContext, memoryInstructions, parseFacts } from "@/lib/memory-rules";

describe("Aprender com a equipe", () => {
  it("só pergunta de verdade vira sugestão", () => {
    expect(looksLikeQuestion("Vocês atendem aos domingos?")).toBe(true);
    expect(looksLikeQuestion("quanto fica o pacote de 10 sessões")).toBe(true);
    expect(looksLikeQuestion("ok obrigada")).toBe(false);
    expect(looksLikeQuestion("3")).toBe(false);
    expect(looksLikeQuestion("tá?")).toBe(false);
  });
  it("mesma pergunta, com acento ou pontuação diferente", () => {
    expect(sameQuestion("Vocês atendem domingo?", "voces atendem domingo")).toBe(true);
    expect(sameQuestion("Atendem domingo?", "Atendem sábado?")).toBe(false);
  });
});

describe("Memória do cliente", () => {
  it("guarda preferências, no máximo 3 por vez, sem repetir", () => {
    const raw = '{"facts":["Prefere horários de manhã.","Gosta de ser atendida pela Ana.","Prefere horários de manhã.","Conheceu pelo Instagram.","Quer fazer limpeza de pele."]}';
    expect(parseFacts(raw, [])).toEqual(["Prefere horários de manhã.", "Gosta de ser atendida pela Ana.", "Conheceu pelo Instagram."]);
    expect(parseFacts(raw, ["prefere horarios de manha"])).toEqual(["Gosta de ser atendida pela Ana.", "Conheceu pelo Instagram.", "Quer fazer limpeza de pele."]);
  });
  it("nunca guarda saúde nem dado sensível, mesmo se a IA mandar", () => {
    const raw = JSON.stringify({ facts: [
      "Está grávida de 5 meses.", "Tem alergia a ácidos.", "Toma remédio para pressão.", "Faz tratamento para depressão.",
      "Quer emagrecer 10 kg.", "É evangélica.", "Passou o CPF 123.", "Prefere sábado de manhã.",
    ] });
    expect(parseFacts(raw, [])).toEqual(["Prefere sábado de manhã."]);
  });
  it("resposta fora do formato não grava nada", () => {
    expect(parseFacts("não achei nada", [])).toEqual([]);
    expect(parseFacts('{"facts":"x"}', [])).toEqual([]);
    expect(parseFacts('{"facts":[42, "ok", "' + "x".repeat(200) + '"]}', [])).toEqual([]);
  });
  it("instruções proíbem saúde; memória entra no contexto só como informação", () => {
    expect(memoryInstructions("Studio")).toContain("NUNCA anote nada de saúde");
    expect(memoryContext(["Prefere manhã."])).toBe("### Sobre este cliente (memória)\n- Prefere manhã.");
    expect(memoryContext([])).toBe("");
  });
});
