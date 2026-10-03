// Quadro único de Máquinas: as 6 camadas na ordem definida e os modelos de E-mail Marketing (só preenchem o formulário).
import { describe, expect, it } from "vitest";
import { AUTOMATION_INFO, BOARD_LAYERS, BOARD_ORDER } from "@/lib/automacoes-board";
import { EMAIL_MACHINE_MODELS, describeFilters, isSchedule, validateTemplate } from "@/lib/email-marketing-rules";
import { MACHINE_LAYERS } from "@/lib/maquinas-rules";

describe("Camadas do quadro", () => {
  it("são 6, sem numeração e na ordem: antes, durante, depois, relacionamento, e-mail marketing, integrações", () => {
    expect(BOARD_LAYERS.map((l) => l.key)).toEqual(["antes", "durante", "depois", "relacionamento", "email_marketing", "integracoes"]);
    expect(BOARD_LAYERS.map((l) => l.title)).toEqual([
      "Antes do atendimento", "Durante a conversa", "Depois do atendimento", "Relacionamento", "E-mail Marketing", "Integrações",
    ]);
    for (const l of BOARD_LAYERS) expect(l).not.toHaveProperty("n"); // sem numeração 01, 02...
  });
  it("as máquinas de sistema ficam nas camadas 01 a 03; a camada 05 não vira camada do banco", () => {
    for (const k of BOARD_ORDER) expect(["antes", "durante", "depois"]).toContain(AUTOMATION_INFO[k].layer);
    expect(MACHINE_LAYERS as readonly string[]).not.toContain("email_marketing"); // máquina por evento não escolhe a camada 05
    for (const l of MACHINE_LAYERS) expect(BOARD_LAYERS.some((b) => b.key === l)).toBe(true); // toda camada do banco aparece no quadro
  });
});

describe("Modelos de E-mail Marketing", () => {
  it("têm chave única, filtros descritíveis, agenda válida e intervalo dentro do limite do banco", () => {
    expect(EMAIL_MACHINE_MODELS.length).toBeGreaterThanOrEqual(1);
    expect(new Set(EMAIL_MACHINE_MODELS.map((m) => m.key)).size).toBe(EMAIL_MACHINE_MODELS.length);
    for (const m of EMAIL_MACHINE_MODELS) {
      expect(m.name.length).toBeGreaterThan(0);
      expect(m.name.length).toBeLessThanOrEqual(80);
      expect(Object.keys(m.filters).length).toBeGreaterThan(0);
      expect(describeFilters(m.filters)).not.toBe("Todos os contatos");
      expect(isSchedule(m.schedule)).toBe(true);
      expect(m.min_interval_days).toBeGreaterThanOrEqual(1);
      expect(m.min_interval_days).toBeLessThanOrEqual(365);
    }
  });
  it("um modelo nunca envia nada sozinho: é só preenchimento (sem modo 'agora')", () => {
    for (const m of EMAIL_MACHINE_MODELS) expect(m.schedule.mode).toBe("recorrente");
  });
  it("(sanidade) o template padrão continua válido", () => {
    expect(validateTemplate({ name: "x", subject: "s", body: "b", button_label: "", button_url: "" }).ok).toBe(true);
  });
});
