// Filtro de Contatos (lista, ações em lote e exportação usam o mesmo): só valores válidos, contato mesclado nunca entra, seleção "todos menos exceções".
import { describe, expect, it, vi } from "vitest";
import { applyContactFilter, parseContactFilter, resolveSelectionIds } from "@/lib/contact-filter";

describe("filtro de contatos", () => {
  it("só aceita os campos conhecidos e limpa os valores", () => {
    expect(parseContactFilter({ busca: "  Maria  ", filtro: "incompletos", etiqueta: " VIP ", lixo: "x" })).toEqual({ busca: "Maria", filtro: "incompletos", etiqueta: "vip" });
    expect(parseContactFilter({ filtro: "outro", busca: 5 })).toEqual({});
    expect(parseContactFilter(null)).toEqual({});
  });
  it("sempre exclui contato mesclado e aplica busca, incompleto e etiqueta", () => {
    const calls: string[] = [];
    const q: Record<string, unknown> = {};
    for (const m of ["is", "or", "contains"]) q[m] = (...a: unknown[]) => { calls.push(`${m}:${a.map(String).join("|")}`); return q; };
    applyContactFilter(q as never, { busca: "ana,(x)", etiqueta: "vip" });
    expect(calls[0]).toBe("is:merged_into|null");
    expect(calls[1]).toMatch(/^or:name\.ilike\.%anax%/); // vírgula e parênteses não escapam do filtro
    expect(calls[2]).toBe("contains:tags|vip");
  });
  it("seleção por ids só aceita ids bem formados; 'todos' do filtro desconta as exceções e pagina", async () => {
    const uuid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
    expect(await resolveSelectionIds({ from: vi.fn() }, "c", { all: false, ids: [uuid(1), "x; drop", uuid(1), uuid(2)] })).toEqual([uuid(1), uuid(2)]);
    const pages = [Array.from({ length: 1000 }, (_, i) => ({ id: uuid(i + 1) })), [{ id: uuid(5000) }]];
    let page = 0;
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "or", "contains", "order"]) chain[m] = () => chain;
    chain.range = async () => ({ data: pages[page++] });
    const ids = await resolveSelectionIds({ from: () => chain }, "c", { all: true, excluded: [uuid(2), uuid(5000)], filter: { etiqueta: "vip" } });
    expect(ids).toHaveLength(999);
    expect(ids).not.toContain(uuid(2));
    expect(ids).not.toContain(uuid(5000));
  });
});
