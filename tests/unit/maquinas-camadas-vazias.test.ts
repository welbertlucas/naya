// Quadro de Máquinas: camada sem nenhum cartão não aparece (ex.: "Antes do atendimento" sem a Agenda, que ficava só com o título e um espaço vazio).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOARD_LAYERS, BOARD_ORDER, layerHasCards } from "@/lib/automacoes-board";
import { machineNeedsAgenda } from "@/lib/maquinas-rules";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const shown = (o: { visibleKinds: string[]; customLayers?: string[]; special?: ("primeiro")[] }) =>
  BOARD_LAYERS.filter((l) => layerHasCards(l.key, { visibleKinds: o.visibleKinds, customLayers: o.customLayers ?? [], special: o.special })).map((l) => l.key);
const KINDS_SEM_EVO = BOARD_ORDER.filter((k) => k !== "cobranca_evo");

describe("layerHasCards", () => {
  it("com a Agenda ligada, aparecem as camadas que têm cartão (Primeiro atendimento só com o cartão do cadastro do e-mail)", () => {
    expect(shown({ visibleKinds: KINDS_SEM_EVO, special: ["primeiro"] })).toEqual(["primeiro", "antes", "durante", "depois", "email_marketing"]);
    expect(shown({ visibleKinds: KINDS_SEM_EVO })).toEqual(["antes", "durante", "depois", "email_marketing"]);
  });
  it("sem a Agenda, 'Antes do atendimento' some (confirmação e lembrete dependem dela); as outras ficam", () => {
    const visibleKinds = KINDS_SEM_EVO.filter((k) => !machineNeedsAgenda({ kind: k }));
    expect(visibleKinds).not.toContain("confirmacao");
    expect(shown({ visibleKinds, special: ["primeiro"] })).toEqual(["primeiro", "durante", "depois", "email_marketing"]);
  });
  it("o cartão do cadastro do e-mail basta para a camada 'primeiro' aparecer, e sem ele ela some", () => {
    expect(shown({ visibleKinds: ["nps"] })).toEqual(["depois", "email_marketing"]);
    expect(shown({ visibleKinds: ["nps"], special: ["primeiro"] })).toEqual(["primeiro", "depois", "email_marketing"]);
  });
  it("uma máquina criada pela empresa traz a camada dela, e a de E-mail Marketing nunca some (é onde se começa uma máquina para um público)", () => {
    expect(shown({ visibleKinds: [], customLayers: ["antes"] })).toEqual(["antes", "email_marketing"]);
    expect(shown({ visibleKinds: [] })).toEqual(["email_marketing"]);
  });
});

describe("quadro", () => {
  const page = src("src/app/c/[slug]/maquinas/page.tsx");
  it("usa só as camadas com cartão e ajusta as colunas ao número delas", () => {
    expect(page).toContain("const shownLayers = layers.filter((l) => layerHasCards(l.key, {");
    expect(page).toContain("COLS[shownLayers.length]");
    expect(page).toContain("{shownLayers.map((layer) => {");
    expect(page).toContain('2: "xl:grid-cols-2"');
    expect(page).toContain('special: pedidoEmailCard ? ["primeiro"] : []');
    expect(page).toContain('5: "xl:grid-cols-3 2xl:grid-cols-5"');
  });
});
