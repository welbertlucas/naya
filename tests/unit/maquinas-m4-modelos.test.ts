// M4 (docs/DESENHO_RADAR_CAMPANHAS.md): um modelo por motivo. "Aniversariantes da semana" sai dos modelos de e-mail; "Feliz aniversário" sugere um passo de e-mail opcional.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EMAIL_MACHINE_MODELS } from "@/lib/email-marketing-rules";
import { MACHINE_MODELS, machineModel, splitDelay, validateMachine } from "@/lib/maquinas-rules";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const TEMPLATE = "123e4567-e89b-12d3-a456-426614174000";

describe("M4: modelos de e-mail", () => {
  it("'Aniversariantes da semana' saiu; ficam 'Quem sumiu' e 'Boas-vindas a novos clientes'", () => {
    expect(EMAIL_MACHINE_MODELS.map((m) => m.key)).toEqual(["sumidos", "novos"]);
    expect(EMAIL_MACHINE_MODELS.some((m) => m.name === "Aniversariantes da semana")).toBe(false);
  });
});

describe("M4: Feliz aniversário com e-mail opcional", () => {
  const m = machineModel("aniversario")!;
  it("o modelo sugere um passo de e-mail no mesmo dia e a descrição diz que o e-mail é opcional; os outros modelos não sugerem", () => {
    expect(m.suggestEmailStep).toEqual({ delay_minutes: 0 });
    expect(m.description).toContain("se quiser, por e-mail");
    expect(MACHINE_MODELS.filter((x) => x.suggestEmailStep).map((x) => x.key)).toEqual(["aniversario"]);
  });
  it("o modelo com o passo de e-mail sugerido passa na validação: chat no passo 1, e-mail com template no passo 2; sem o e-mail também passa", () => {
    const chat = { text: m.steps[0].text, delay: splitDelay(m.steps[0].delay_minutes).value, unit: splitDelay(m.steps[0].delay_minutes).unit, channels: ["whatsapp"] };
    const base = { name: m.name, description: m.description, layer: m.layer, trigger: m.trigger, channels: ["whatsapp", "email"], stop_when: m.stop_when, cooldown_days: m.cooldown_days };
    const com = validateMachine({ ...base, steps: [chat, { text: "", delay: 0, unit: "minutos", channels: ["email"], email_template_id: TEMPLATE }] });
    expect(com).toMatchObject({ ok: true });
    if (com.ok) expect(com.value.steps.map((s) => s.channels)).toEqual([["whatsapp"], ["email"]]);
    expect(validateMachine({ ...base, channels: ["whatsapp"], steps: [chat] })).toMatchObject({ ok: true });
  });
  it("a página só acrescenta o passo com o e-mail pronto e um template ativo; a pessoa pode remover o último passo", () => {
    const page = src("src/app/c/[slug]/maquinas/nova/evento/page.tsx");
    expect(page).toContain("model?.suggestEmailStep && !emailServiceProblem() && emailTemplate");
    expect(page).toContain("steps: emailStep ? [...model.steps, emailStep] : model.steps");
    expect(page).toContain("Remover passo");
    expect(src("src/components/machine-form.tsx")).toContain("Remover passo");
  });
});
