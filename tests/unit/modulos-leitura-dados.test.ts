// Leitura do estado dos módulos no servidor: tolerante a erro e sem efeito colateral fora do 'shadow'.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
type Row = { data: unknown; error: { message: string } | null };
const h = vi.hoisted(() => ({
  clientRow: { data: { module_enforcement: "off" }, error: null } as { data: unknown; error: { message: string } | null },
  disabled: { data: [], error: null } as { data: unknown; error: { message: string } | null },
  userRpcs: [] as string[],
  adminRpcs: [] as { fn: string; args: Record<string, unknown> }[],
  adminResult: { data: true, error: null } as { data: unknown; error: { message: string } | null },
  adminThrows: false,
  afterThrows: false,
}));
vi.mock("next/server", () => ({
  after: (fn: () => unknown) => { if (h.afterThrows) throw new Error("fora de requisição"); return Promise.resolve(fn()); },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => { const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: async () => h.clientRow }; return q; },
    rpc: async (fn: string) => { h.userRpcs.push(fn); return h.disabled as Row; },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => { if (h.adminThrows) throw new Error("rede"); h.adminRpcs.push({ fn, args }); return h.adminResult; },
  }),
}));

let n = 0;
const id = () => `empresa-${++n}`; // getModuleAccess é cache por requisição: uma empresa diferente por caso
beforeEach(() => {
  h.clientRow = { data: { module_enforcement: "off" }, error: null };
  h.disabled = { data: [], error: null };
  h.userRpcs = []; h.adminRpcs = []; h.adminResult = { data: true, error: null }; h.adminThrows = false; h.afterThrows = false;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("getModuleAccess", () => {
  it("coluna ainda não existe (migração não aplicada): sem restrição e sem chamar a função", async () => {
    h.clientRow = { data: null, error: { message: "column clients.module_enforcement does not exist" } };
    const { getModuleAccess } = await import("@/lib/module-access-data");
    expect(await getModuleAccess(id())).toEqual({ enforcement: "off", disabled: [] });
    expect(h.userRpcs).toEqual([]);
  });
  it("'off' não consulta a lista de módulos (zero custo extra)", async () => {
    const { getModuleAccess } = await import("@/lib/module-access-data");
    expect(await getModuleAccess(id())).toEqual({ enforcement: "off", disabled: [] });
    expect(h.userRpcs).toEqual([]);
  });
  it("'on' devolve os módulos desligados e ignora chave desconhecida", async () => {
    h.clientRow = { data: { module_enforcement: "on" }, error: null };
    h.disabled = { data: ["agenda", "coisa_nova"], error: null };
    const { getModuleAccess } = await import("@/lib/module-access-data");
    expect(await getModuleAccess(id())).toEqual({ enforcement: "on", disabled: ["agenda"] });
    expect(h.userRpcs).toEqual(["disabled_modules"]);
    expect(h.adminRpcs).toEqual([]); // fora do shadow nada é registrado
  });
  it("erro ao ler a lista: segue sem restrição (camada só de tela) e registra o erro", async () => {
    h.clientRow = { data: { module_enforcement: "on" }, error: null };
    h.disabled = { data: null, error: { message: "permission denied" } };
    const { getModuleAccess } = await import("@/lib/module-access-data");
    expect(await getModuleAccess(id())).toEqual({ enforcement: "on", disabled: [] });
    expect(console.error).toHaveBeenCalled();
  });
  it("'shadow' não bloqueia e registra o bloqueio hipotético por módulo, com o contexto da tela", async () => {
    h.clientRow = { data: { module_enforcement: "shadow" }, error: null };
    h.disabled = { data: ["agenda"], error: null };
    const { getModuleAccess } = await import("@/lib/module-access-data");
    const cid = id();
    expect(await getModuleAccess(cid)).toEqual({ enforcement: "shadow", disabled: ["agenda"] });
    await Promise.resolve();
    expect(h.adminRpcs).toEqual([{ fn: "module_gate", args: { target: cid, key: "agenda", context: "ui:menu" } }]);
  });
  it("'shadow' sem módulo desligado não registra nada; fora de uma requisição o registro é só pulado", async () => {
    h.clientRow = { data: { module_enforcement: "shadow" }, error: null };
    const { getModuleAccess } = await import("@/lib/module-access-data");
    await getModuleAccess(id());
    expect(h.adminRpcs).toEqual([]);
    h.disabled = { data: ["agenda"], error: null };
    h.afterThrows = true;
    expect(await getModuleAccess(id())).toEqual({ enforcement: "shadow", disabled: ["agenda"] });
  });
});

describe("moduleAllowed (servidor sem sessão)", () => {
  it("só bloqueia quando a decisão do banco é false", async () => {
    const { moduleAllowed } = await import("@/lib/module-access-data");
    h.adminResult = { data: false, error: null };
    expect(await moduleAllowed("c1", "agenda", "x")).toBe(false);
    h.adminResult = { data: true, error: null };
    expect(await moduleAllowed("c1", "agenda", "x")).toBe(true);
    expect(h.adminRpcs.at(-1)).toEqual({ fn: "module_gate", args: { target: "c1", key: "agenda", context: "x" } });
  });
  it("erro do banco, função inexistente ou rede fora: libera", async () => {
    const { moduleAllowed } = await import("@/lib/module-access-data");
    h.adminResult = { data: null, error: { message: "function module_gate does not exist" } };
    expect(await moduleAllowed("c1", "agenda", "x")).toBe(true);
    h.adminThrows = true;
    expect(await moduleAllowed("c1", "agenda", "x")).toBe(true);
  });
});
