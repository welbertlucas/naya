// createReport com o módulo Agenda desligado: a seção Agenda não pode ser montada nem guardada.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const isModuleOff = vi.fn();
const buildReport = vi.fn();
const insert = vi.fn();
vi.mock("@/lib/module-access-data", () => ({ isModuleOff: (...a: unknown[]) => isModuleOff(...a) }));
vi.mock("@/lib/report-builder-data", () => ({ buildReport: (...a: unknown[]) => buildReport(...a) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: "Ana" }),
    from: () => ({ insert: (row: unknown) => { insert(row); return { select: () => ({ single: async () => ({ data: { id: "r1" }, error: null }) }) }; } }),
  }),
}));

import { createReport } from "@/lib/report-store";

const client = { id: "c1", name: "Studio" };

beforeEach(() => {
  vi.clearAllMocks();
  buildReport.mockResolvedValue({ title: "Relatório", client: "Studio", period: "mês", compare: "mês anterior", blocks: [] });
});

describe("createReport e o módulo Agenda", () => {
  it("com a Agenda desligada, a seção agenda não vai para o gerador nem para o registro", async () => {
    isModuleOff.mockResolvedValue(true);
    await createReport(client, { secoes: "resumo,agenda,nps" });
    expect(isModuleOff).toHaveBeenCalledWith("c1", "agenda", "report:create");
    expect(buildReport.mock.calls[0][2]).toEqual(["resumo", "nps"]);
    const row = insert.mock.calls[0][0] as { sections: string[]; params: { secoes: string } };
    expect(row.sections).toEqual(["resumo", "nps"]);
    expect(row.params.secoes).toBe("resumo,nps");
  });
  it("com a Agenda desligada, o modelo 'dono' também sai sem a seção agenda", async () => {
    isModuleOff.mockResolvedValue(true);
    await createReport(client, { modelo: "dono" });
    expect(buildReport.mock.calls[0][2]).not.toContain("agenda");
    expect((insert.mock.calls[0][0] as { sections: string[] }).sections).not.toContain("agenda");
  });
  it("com a Agenda ligada nada muda: a seção agenda segue no relatório", async () => {
    isModuleOff.mockResolvedValue(false);
    await createReport(client, { secoes: "resumo,agenda,nps" });
    expect(buildReport.mock.calls[0][2]).toEqual(["resumo", "agenda", "nps"]);
    expect((insert.mock.calls[0][0] as { sections: string[] }).sections).toEqual(["resumo", "agenda", "nps"]);
  });
});
