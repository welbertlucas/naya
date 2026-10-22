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
  adminTables: {} as Record<string, { data: unknown; error: { message: string } | null }>,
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
    from: (table: string) => {
      if (h.adminThrows) throw new Error("rede");
      const res = h.adminTables[table] ?? { data: null, error: null };
      const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: async () => res, then: (ok: (v: unknown) => unknown) => Promise.resolve(res).then(ok) };
      return q;
    },
  }),
}));

let n = 0;
const id = () => `empresa-${++n}`; // getModuleAccess é cache por requisição: uma empresa diferente por caso
beforeEach(() => {
  h.clientRow = { data: { module_enforcement: "off" }, error: null };
  h.disabled = { data: [], error: null };
  h.userRpcs = []; h.adminRpcs = []; h.adminResult = { data: true, error: null }; h.adminThrows = false; h.afterThrows = false; h.adminTables = {};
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
  it("'shadow' devolve o estado sem bloquear e a leitura em si não grava nada (quem consome decide registrar)", async () => {
    h.clientRow = { data: { module_enforcement: "shadow" }, error: null };
    h.disabled = { data: ["agenda"], error: null };
    const { getModuleAccess } = await import("@/lib/module-access-data");
    expect(await getModuleAccess(id())).toEqual({ enforcement: "shadow", disabled: ["agenda"] });
    await Promise.resolve();
    expect(h.adminRpcs).toEqual([]);
  });
});

describe("noteShadow", () => {
  it("em 'shadow' registra um bloqueio hipotético por módulo desligado, com o contexto de quem perguntou", async () => {
    const { noteShadow } = await import("@/lib/module-access-data");
    noteShadow("c1", { enforcement: "shadow", disabled: ["agenda"] }, "ui:menu");
    await Promise.resolve(); await Promise.resolve();
    expect(h.adminRpcs).toEqual([{ fn: "module_gate", args: { target: "c1", key: "agenda", context: "ui:menu" } }]);
  });
  it("em 'off' e 'on' não registra; em 'shadow' sem módulo desligado também não; fora de uma requisição só pula", async () => {
    const { noteShadow } = await import("@/lib/module-access-data");
    noteShadow("c1", { enforcement: "off", disabled: ["agenda"] }, "x");
    noteShadow("c1", { enforcement: "on", disabled: ["agenda"] }, "x");
    noteShadow("c1", { enforcement: "shadow", disabled: [] }, "x");
    noteShadow("c1", { enforcement: "shadow", disabled: ["agenda"] }, "x", []);
    h.afterThrows = true;
    expect(() => noteShadow("c1", { enforcement: "shadow", disabled: ["agenda"] }, "x")).not.toThrow();
    await Promise.resolve();
    expect(h.adminRpcs).toEqual([]);
  });
});

describe("permBlockedByModule e moduleBlockedPerms (ações e telas com sessão)", () => {
  it("'on' com Agenda desligada: a permissão 'agenda' está bloqueada; as outras não", async () => {
    h.clientRow = { data: { module_enforcement: "on" }, error: null };
    h.disabled = { data: ["agenda"], error: null };
    const { permBlockedByModule, moduleBlockedPerms } = await import("@/lib/module-access-data");
    const cid = id();
    expect(await permBlockedByModule(cid, "agenda", "action:agenda")).toBe(true);
    expect(await permBlockedByModule(cid, "conversas", "action:conversas")).toBe(false);
    expect(await moduleBlockedPerms(cid, "assistente")).toEqual(["agenda"]);
    expect(h.adminRpcs).toEqual([]);
  });
  it("'shadow': não bloqueia e registra só para a permissão que o módulo governa, com o contexto da ação", async () => {
    h.clientRow = { data: { module_enforcement: "shadow" }, error: null };
    h.disabled = { data: ["agenda"], error: null };
    const { permBlockedByModule } = await import("@/lib/module-access-data");
    const cid = id();
    expect(await permBlockedByModule(cid, "agenda", "action:agenda")).toBe(false);
    expect(await permBlockedByModule(cid, "conversas", "action:conversas")).toBe(false);
    await Promise.resolve(); await Promise.resolve();
    expect(h.adminRpcs).toEqual([{ fn: "module_gate", args: { target: cid, key: "agenda", context: "action:agenda" } }]);
  });
  it("'off', migração ausente ou erro: nada bloqueado", async () => {
    const { permBlockedByModule } = await import("@/lib/module-access-data");
    expect(await permBlockedByModule(id(), "agenda", "x")).toBe(false);
    h.clientRow = { data: null, error: { message: "column does not exist" } };
    expect(await permBlockedByModule(id(), "agenda", "x")).toBe(false);
  });
});

describe("isModuleOff (telas com sessão)", () => {
  it("'on' com o módulo desligado: true; módulo ligado: false", async () => {
    h.clientRow = { data: { module_enforcement: "on" }, error: null };
    h.disabled = { data: ["agenda"], error: null };
    const { isModuleOff } = await import("@/lib/module-access-data");
    expect(await isModuleOff(id(), "agenda", "ui:dashboard")).toBe(true);
    h.disabled = { data: [], error: null };
    expect(await isModuleOff(id(), "agenda", "ui:dashboard")).toBe(false);
  });
  it("'shadow': false e registra o contexto da tela; 'off' ou erro: false sem registrar", async () => {
    h.clientRow = { data: { module_enforcement: "shadow" }, error: null };
    h.disabled = { data: ["agenda"], error: null };
    const { isModuleOff } = await import("@/lib/module-access-data");
    const cid = id();
    expect(await isModuleOff(cid, "agenda", "ui:radar")).toBe(false);
    await Promise.resolve(); await Promise.resolve();
    expect(h.adminRpcs).toEqual([{ fn: "module_gate", args: { target: cid, key: "agenda", context: "ui:radar" } }]);
    h.adminRpcs = [];
    h.clientRow = { data: { module_enforcement: "off" }, error: null };
    expect(await isModuleOff(id(), "agenda", "ui:radar")).toBe(false);
    h.clientRow = { data: null, error: { message: "column does not exist" } };
    expect(await isModuleOff(id(), "agenda", "ui:radar")).toBe(false);
    expect(h.adminRpcs).toEqual([]);
  });
});

describe("getModuleAccessAdmin (MCP, sem sessão)", () => {
  it("'on' devolve os módulos desabilitados e os vencidos; ignora habilitados e chaves desconhecidas", async () => {
    h.adminTables = {
      clients: { data: { module_enforcement: "on" }, error: null },
      client_modules: { data: [
        { module_key: "agenda", status: "enabled", valid_until: "2000-01-01T00:00:00Z" },
        { module_key: "coisa_nova", status: "disabled", valid_until: null },
      ], error: null },
    };
    const { getModuleAccessAdmin } = await import("@/lib/module-access-data");
    expect(await getModuleAccessAdmin("c1")).toEqual({ enforcement: "on", disabled: ["agenda"] });
    h.adminTables.client_modules = { data: [{ module_key: "agenda", status: "enabled", valid_until: "2999-01-01T00:00:00Z" }], error: null };
    expect(await getModuleAccessAdmin("c1")).toEqual({ enforcement: "on", disabled: [] });
  });
  it("'off', sem linha, erro de leitura ou rede fora: sem restrição", async () => {
    const { getModuleAccessAdmin } = await import("@/lib/module-access-data");
    h.adminTables = { clients: { data: { module_enforcement: "off" }, error: null } };
    expect(await getModuleAccessAdmin("c1")).toEqual({ enforcement: "off", disabled: [] });
    h.adminTables = { clients: { data: null, error: { message: "column does not exist" } } };
    expect(await getModuleAccessAdmin("c1")).toEqual({ enforcement: "off", disabled: [] });
    h.adminTables = {};
    expect(await getModuleAccessAdmin("c1")).toEqual({ enforcement: "off", disabled: [] });
    h.adminThrows = true;
    expect(await getModuleAccessAdmin("c1")).toEqual({ enforcement: "off", disabled: [] });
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
