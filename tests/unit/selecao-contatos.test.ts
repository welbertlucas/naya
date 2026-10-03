import { describe, expect, it } from "vitest";
import { EMPTY_SEL, countSelected, isSelected, pageState, selectAllMatching, snapshot, toggleOne, togglePage } from "@/lib/contact-selection-rules";

const page1 = ["a", "b", "c"], page2 = ["d", "e", "f"];
describe("seleção de contatos", () => {
  it("marca um a um e conta", () => {
    let s = toggleOne(EMPTY_SEL, "a"); s = toggleOne(s, "b");
    expect(isSelected(s, "a")).toBe(true); expect(isSelected(s, "c")).toBe(false);
    expect(countSelected(s, 100)).toBe(2);
    expect(pageState(s, page1)).toEqual({ all: false, some: true }); // estado intermediário
    s = toggleOne(s, "a");
    expect(isSelected(s, "a")).toBe(false);
  });
  it("cabeçalho: marca a página, depois desmarca a página", () => {
    let s = togglePage(EMPTY_SEL, page1);
    expect(pageState(s, page1)).toEqual({ all: true, some: false }); expect(countSelected(s, 6)).toBe(3);
    s = togglePage(s, page1);
    expect(countSelected(s, 6)).toBe(0); expect(pageState(s, page1)).toEqual({ all: false, some: false });
  });
  it("com parte marcada, o cabeçalho completa a página (não desmarca)", () => {
    const s = togglePage(toggleOne(EMPTY_SEL, "a"), page1);
    expect(pageState(s, page1).all).toBe(true);
  });
  it("a seleção atravessa as páginas", () => {
    let s = togglePage(EMPTY_SEL, page1); s = togglePage(s, page2);
    expect(countSelected(s, 6)).toBe(6);
    expect(pageState(s, page1).all && pageState(s, page2).all).toBe(true);
    s = toggleOne(s, "d"); // volta à página 2 e tira um
    expect(countSelected(s, 6)).toBe(5); expect(pageState(s, page2)).toEqual({ all: false, some: true });
  });
  it("todos do resultado: conta pelo total e guarda só as exceções", () => {
    let s = selectAllMatching();
    expect(countSelected(s, 12458)).toBe(12458); expect(isSelected(s, "qualquer-id")).toBe(true);
    s = toggleOne(s, "a"); s = toggleOne(s, "b"); // desmarca dois
    expect(countSelected(s, 12458)).toBe(12456); expect(isSelected(s, "a")).toBe(false);
    expect(pageState(s, page1)).toEqual({ all: false, some: true });
    s = togglePage(s, page1); // completa a página: tira as exceções
    expect(countSelected(s, 12458)).toBe(12458);
    s = togglePage(s, page1); // desmarca a página inteira: viram exceções
    expect(countSelected(s, 12458)).toBe(12455);
  });
  it("snapshot para ação em massa: ids marcados, ou todos do filtro menos as exceções", () => {
    expect(snapshot(toggleOne(EMPTY_SEL, "x"), { busca: "ana" })).toEqual({ all: false, ids: ["x"] });
    expect(snapshot(toggleOne(selectAllMatching(), "x"), { busca: "ana" })).toEqual({ all: true, excluded: ["x"], filter: { busca: "ana" } });
  });
});
