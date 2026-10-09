import { beforeEach, describe, expect, it, vi } from "vitest";

// F23-B: o MCP (endereço secreto, sem OAuth) só vale para empresa de demonstração (clients.demo = true), tanto na criação
// do token quanto no uso. Banco simulado: sem rede, sem serviço real.
type Res = { data?: unknown; count?: number | null; error?: unknown };
// Cadeia do supabase-js: qualquer método devolve a própria cadeia; await e maybeSingle resolvem o resultado da tabela.
const chain = (res: Res | (() => Res)) => {
  const get = () => (typeof res === "function" ? res() : res);
  const p: unknown = new Proxy({}, {
    get: (_t, k) => (k === "then" ? (ok: (v: Res) => unknown) => Promise.resolve(get()).then(ok)
      : k === "maybeSingle" ? () => Promise.resolve(get()) : () => p),
  });
  return p;
};

const h = vi.hoisted(() => ({
  tables: {} as Record<string, unknown>,
  updates: [] as { table: string }[],
  inserts: [] as { table: string; row: Record<string, unknown> }[],
  toolsMode: [] as string[],
}));

vi.mock("@/lib/assistant-ai", () => ({
  toolSpecs: (_ctx: unknown, mode: string) => {
    h.toolsMode.push(mode);
    return {
      resumo: { perm: null, description: "r", inputSchema: {}, execute: async () => "" },
      buscar_contato: { perm: "clientes", description: "b", inputSchema: {}, execute: async () => "" },
      agendar: { perm: "agenda", write: true, description: "a", inputSchema: {}, execute: async () => "" },
      desmarcar: { perm: "agenda", write: true, description: "d", inputSchema: {}, execute: async () => "" },
    };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const base = chain(() => (h.tables[table] as Res) ?? { data: null }) as Record<string, unknown>;
      return new Proxy(base, {
        get: (_t, k) => k === "update" ? () => { h.updates.push({ table }); return chain({}); }
          : k === "insert" ? (row: Record<string, unknown>) => { h.inserts.push({ table, row }); return Promise.resolve({ error: null }); }
          : (base as Record<string | symbol, unknown>)[k],
      });
    },
  }),
}));

import { authorize } from "@/lib/mcp-auth";

const TOKEN = `ny_${"a".repeat(48)}`;
const CID = "11111111-1111-1111-1111-111111111111";
const row = (client: unknown, over: Record<string, unknown> = {}) => ({ data: { id: "t1", client_id: CID, user_id: "u1", user_name: "Ana", revoked_at: null, clients: client, ...over } });
const demoClient = { id: CID, slug: "demo", name: "Empresa Demo", demo: true };
const member = (perms: string[], is_owner = false) => ({ data: { roles: { is_owner, perms } } });
const names = (a: Awaited<ReturnType<typeof authorize>>) => Object.keys(a?.tools ?? {}).sort();

beforeEach(() => { h.tables = {}; h.updates = []; h.inserts = []; h.toolsMode = []; });

describe("authorize (uso do token)", () => {
  it("empresa real (demo=false): nega mesmo com token, vínculo e permissão válidos, e não marca uso nem monta ferramentas", async () => {
    h.tables = { mcp_tokens: row({ ...demoClient, demo: false }), members: member([], true), naya_staff: { data: null } };
    expect(await authorize(TOKEN)).toBeNull();
    expect(h.updates).toEqual([]);
    expect(h.toolsMode).toEqual([]);
  });

  it("empresa real nega também quem é da equipe Naya (token antigo deixa de funcionar)", async () => {
    h.tables = { mcp_tokens: row({ ...demoClient, demo: false }), members: { data: null }, naya_staff: { data: { user_id: "u1" } } };
    expect(await authorize(TOKEN)).toBeNull();
  });

  it("demo=false é recusado em cada chamada: o mesmo token passa a ser negado quando a empresa deixa de ser demo", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member(["conectores"]), naya_staff: { data: null } };
    expect(await authorize(TOKEN)).not.toBeNull();
    h.tables = { mcp_tokens: row({ ...demoClient, demo: false }), members: member(["conectores"]), naya_staff: { data: null } };
    expect(await authorize(TOKEN)).toBeNull();
  });

  it("empresa demo com a permissão conectores: autoriza e usa o modo mcp", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member(["conectores", "clientes"]), naya_staff: { data: null } };
    const a = await authorize(TOKEN);
    expect(a?.client).toEqual(demoClient);
    expect(h.toolsMode).toEqual(["mcp"]);
    expect(h.updates).toEqual([{ table: "mcp_tokens" }]); // last_used_at
  });

  it("empresa demo sem a permissão conectores: nega", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member(["clientes", "agenda"]), naya_staff: { data: null } };
    expect(await authorize(TOKEN)).toBeNull();
  });

  it("a pessoa do token não pertence à empresa do token (outra empresa) e não é da equipe: nega", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: { data: null }, naya_staff: { data: null } };
    expect(await authorize(TOKEN)).toBeNull();
  });

  it("filtro de ferramentas por perfil preservado: só as que o perfil permite (e as sem permissão exigida)", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member(["conectores", "clientes"]), naya_staff: { data: null } };
    expect(names(await authorize(TOKEN))).toEqual(["buscar_contato", "resumo"]);
    h.tables = { mcp_tokens: row(demoClient), members: member(["conectores", "agenda"]), naya_staff: { data: null } };
    expect(names(await authorize(TOKEN))).toEqual(["agendar", "desmarcar", "resumo"]);
    h.tables = { mcp_tokens: row(demoClient), members: member([], true), naya_staff: { data: null } }; // dono: tudo
    expect(names(await authorize(TOKEN))).toEqual(["agendar", "buscar_contato", "desmarcar", "resumo"]);
  });

  it.each([
    ["campo demo ausente", { id: CID, slug: "x", name: "X" }],
    ["demo nulo", { id: CID, slug: "x", name: "X", demo: null }],
    ["demo como texto", { id: CID, slug: "x", name: "X", demo: "true" }],
    ["empresa não veio na consulta (falha)", null],
  ])("falha ou ausência do dado de demo nega: %s", async (_n, client) => {
    h.tables = { mcp_tokens: row(client), members: member([], true), naya_staff: { data: { user_id: "u1" } } };
    expect(await authorize(TOKEN)).toBeNull();
    expect(h.toolsMode).toEqual([]);
  });

  it("contrato existente preservado: token malformado, desconhecido ou revogado", async () => {
    expect(await authorize("ny_curto")).toBeNull();
    h.tables = { mcp_tokens: { data: null } };
    expect(await authorize(TOKEN)).toBeNull();
    h.tables = { mcp_tokens: row(demoClient, { revoked_at: "2026-10-01T00:00:00Z" }), members: member([], true), naya_staff: { data: null } };
    expect(await authorize(TOKEN)).toBeNull();
  });
});

// ---- criação do token ----
const s = vi.hoisted(() => ({
  client: { data: null } as Res, user: null as { id: string; email: string } | null, perms: [] as string[], count: 0,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.naya.test" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => (t === "clients" ? chain(() => s.client) : chain(() => ({ count: s.count }))),
    auth: { getUser: async () => ({ data: { user: s.user } }) },
    rpc: async (fn: string) => ({ data: fn === "my_perms" ? s.perms : "Ana" }),
  }),
}));

describe("createMcpToken (criação do endereço)", () => {
  const form = () => { const f = new FormData(); f.set("slug", "demo"); f.set("name", "Meu Claude"); return f; };
  beforeEach(() => { s.client = { data: { id: CID, demo: true } }; s.user = { id: "u1", email: "a@b.test" }; s.perms = ["conectores"]; s.count = 0; });

  it("empresa real: recusa com mensagem clara e não grava nada", async () => {
    const { createMcpToken } = await import("@/app/c/[slug]/conectores/actions");
    s.client = { data: { id: CID, demo: false } }; s.perms = ["*"]; // até o dono é recusado
    const r = await createMcpToken(null, form());
    expect(r?.url).toBeUndefined();
    expect(r?.error).toMatch(/piloto/);
    expect(r?.error).toMatch(/empresas de demonstração/);
    expect(h.inserts).toEqual([]);
  });

  it("demo ausente na consulta: recusa", async () => {
    const { createMcpToken } = await import("@/app/c/[slug]/conectores/actions");
    s.client = { data: { id: CID } };
    expect((await createMcpToken(null, form()))?.error).toMatch(/piloto/);
    expect(h.inserts).toEqual([]);
  });

  it("empresa demo com permissão: cria o endereço e guarda só o hash (comportamento preservado)", async () => {
    const { createMcpToken } = await import("@/app/c/[slug]/conectores/actions");
    const r = await createMcpToken(null, form());
    expect(r?.url).toMatch(/^https:\/\/naya\.test\/api\/mcp\/ny_[0-9a-f]{48}$/);
    expect(h.inserts).toHaveLength(1);
    const ins = h.inserts[0];
    expect(ins.table).toBe("mcp_tokens");
    expect(ins.row).toMatchObject({ client_id: CID, user_id: "u1", name: "Meu Claude" });
    expect(String(ins.row.token_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(ins.row)).not.toContain(r!.url!.split("/").pop()!);
  });

  it("validações existentes preservadas: sem login, sem empresa, sem a permissão e limite de 10 conexões", async () => {
    const { createMcpToken } = await import("@/app/c/[slug]/conectores/actions");
    s.user = null;
    expect((await createMcpToken(null, form()))?.error).toBe("Sem acesso a esta empresa.");
    s.user = { id: "u1", email: "a@b.test" }; s.client = { data: null };
    expect((await createMcpToken(null, form()))?.error).toBe("Sem acesso a esta empresa.");
    s.client = { data: { id: CID, demo: true } }; s.perms = ["agenda"];
    expect((await createMcpToken(null, form()))?.error).toMatch(/permissão/);
    s.perms = ["conectores"]; s.count = 10;
    expect((await createMcpToken(null, form()))?.error).toMatch(/10 conexões/);
    expect(h.inserts).toEqual([]);
  });
});

// F23-C: equipe Naya sem vínculo com a empresa só consulta; com vínculo, segue o perfil.
describe("naya_staff no MCP (F23-C)", () => {
  const staff = { data: { user_id: "u1" } };
  const READ = ["buscar_contato", "resumo"];
  const ALL = ["agendar", "buscar_contato", "desmarcar", "resumo"];

  it("staff sem vínculo: as ferramentas de leitura continuam disponíveis e agendar/desmarcar NÃO são disponibilizadas", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: { data: null }, naya_staff: staff };
    const a = await authorize(TOKEN);
    expect(a).not.toBeNull();
    expect(names(a)).toEqual(READ);
    expect(a?.tools.agendar).toBeUndefined();
    expect(a?.tools.desmarcar).toBeUndefined();
  });

  it("a restrição vale pela marca de escrita da ferramenta, não pelo nome (ferramenta de escrita nova também some)", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: { data: null }, naya_staff: staff };
    const a = await authorize(TOKEN);
    expect(Object.values(a!.tools).some((t) => (t as { write?: boolean }).write)).toBe(false);
  });

  it("staff com vínculo e perfil sem agenda: segue o perfil (sem agenda), mesmo sendo da equipe Naya", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member(["conectores", "clientes"]), naya_staff: staff };
    expect(names(await authorize(TOKEN))).toEqual(READ);
  });

  it("staff com vínculo e perfil com agenda: recebe as ferramentas de agenda do perfil", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member(["conectores", "agenda"]), naya_staff: staff };
    expect(names(await authorize(TOKEN))).toEqual(["agendar", "desmarcar", "resumo"]);
  });

  it("staff com vínculo e perfil SEM a permissão conectores: nega (a equipe Naya não ganha acesso além do perfil)", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member(["agenda", "clientes"]), naya_staff: staff };
    expect(await authorize(TOKEN)).toBeNull();
  });

  it("staff que também é Dono: comportamento existente preservado (tudo)", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member([], true), naya_staff: staff };
    expect(names(await authorize(TOKEN))).toEqual(ALL);
  });

  it("membro sem permissão de agenda não recebe ferramentas de agenda; membro com agenda recebe", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: member(["conectores", "clientes"]), naya_staff: { data: null } };
    expect(names(await authorize(TOKEN))).toEqual(READ);
    h.tables = { mcp_tokens: row(demoClient), members: member(["conectores", "agenda"]), naya_staff: { data: null } };
    expect(names(await authorize(TOKEN))).toEqual(["agendar", "desmarcar", "resumo"]);
  });

  it("sem vínculo e sem ser da equipe: nega (a ausência de vínculo não concede nada)", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: { data: null }, naya_staff: { data: null } };
    expect(await authorize(TOKEN)).toBeNull();
  });

  it("a proteção da F23-B segue valendo: staff sem vínculo ou com vínculo, empresa real nega; token revogado nega", async () => {
    h.tables = { mcp_tokens: row({ ...demoClient, demo: false }), members: { data: null }, naya_staff: staff };
    expect(await authorize(TOKEN)).toBeNull();
    h.tables = { mcp_tokens: row({ ...demoClient, demo: false }), members: member([], true), naya_staff: staff };
    expect(await authorize(TOKEN)).toBeNull();
    h.tables = { mcp_tokens: row(demoClient, { revoked_at: "2026-10-01T00:00:00Z" }), members: { data: null }, naya_staff: staff };
    expect(await authorize(TOKEN)).toBeNull();
  });

  it("o last_used_at e o modo mcp continuam como antes para staff sem vínculo", async () => {
    h.tables = { mcp_tokens: row(demoClient), members: { data: null }, naya_staff: staff };
    await authorize(TOKEN);
    expect(h.toolsMode).toEqual(["mcp"]);
    expect(h.updates).toEqual([{ table: "mcp_tokens" }]);
  });
});
