// Quadro de Máquinas: camada sem nenhum cartão não aparece (ex.: "Antes do atendimento" sem a Agenda, que ficava só com o título e um espaço vazio).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOARD_LAYERS, BOARD_ORDER, layerHasCards, machinesCounter } from "@/lib/automacoes-board";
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
    expect(page).toContain('special: [...(pedidoEmailCard ? ["primeiro" as const] : []), ...(chargesCard ? ["depois" as const] : [])]');
    expect(page).toContain('5: "xl:grid-cols-3 2xl:grid-cols-5"');
  });
});

describe("contador do topo", () => {
  const base = { systemOn: 0, systemShown: 0, customsOn: 0, customsShown: 0, emailsOn: 0, emailsShown: 0 };
  it("o cartão Cadastro do e-mail do contato conta como máquina: sempre no total, e nas ligadas quando está ligado", () => {
    expect(machinesCounter({ ...base, cadastroEmailOn: false })).toEqual({ on: 0, total: 1 });
    expect(machinesCounter({ ...base, cadastroEmailOn: true })).toEqual({ on: 1, total: 1 });
  });
  it("soma as máquinas de sistema visíveis, as da empresa e as de e-mail (o caso da Break Glass: 3 de 4 vira 3 de 5 com o cadastro desligado)", () => {
    const antes = { systemOn: 2, systemShown: 2, customsOn: 0, customsShown: 0, emailsOn: 1, emailsShown: 2 };
    expect(machinesCounter({ ...antes, cadastroEmailOn: false })).toEqual({ on: 3, total: 5 });
    expect(machinesCounter({ ...antes, cadastroEmailOn: true })).toEqual({ on: 4, total: 5 });
  });
  it("a página usa o contador e o cartão ligado/desligado vem do mesmo estado do cartão", () => {
    const page = src("src/app/c/[slug]/maquinas/page.tsx");
    expect(page).toContain("const { on, total } = machinesCounter({");
    expect(page).toContain('cadastroEmailOn: emailMode !== "off"');
    expect(page).toContain("`de ${total} máquinas`");
    expect(page).toContain('active: emailMode !== "off", name: "Cadastro do e-mail do contato"');
  });
});
