// Núcleo do piloto (decisão do dono, 03/12/2026): confere a lista REAL de áreas desligadas na plataforma (src/lib/modules.ts,
// PLATFORM_OFF). O resto da suíte esvazia essa lista (tests/support/plataforma-sem-desligados.ts); aqui ela vale como em produção,
// com o banco em enforcement 'off' e sem nenhuma linha em client_modules.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/modules", async (importOriginal) => await importOriginal<typeof import("@/lib/modules")>());
type Res = { data?: unknown; error?: unknown };
const chain = (res: () => Res) => {
  const p: unknown = new Proxy({}, { get: (_t, k) => (k === "then" ? (ok: (v: Res) => unknown) => Promise.resolve(res()).then(ok) : k === "maybeSingle" ? () => Promise.resolve(res()) : () => p) });
  return p;
};
const CID = "11111111-1111-1111-1111-111111111111";
const h = vi.hoisted(() => ({ tables: {} as Record<string, unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => Promise.resolve(fn()) }));
vi.mock("@/lib/assistant-ai", () => ({ toolSpecs: () => ({ resumo: { perm: null, description: "r", inputSchema: {}, execute: async () => "" } }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => chain(() => ({ data: { module_enforcement: "off" } })), rpc: async () => ({ data: [], error: null }) }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => {
      const base = chain(() => (h.tables[table] as Res) ?? { data: null }) as Record<string, unknown>;
      return new Proxy(base, { get: (_t, k) => (k === "update" ? () => chain(() => ({})) : (base as Record<string | symbol, unknown>)[k]) });
    },
  }),
}));

import { PLATFORM_OFF } from "@/lib/modules";
import { applyModulePerms, OPEN_ACCESS, platformAccess } from "@/lib/module-access";
import { getModuleAccessAdmin, moduleAllowed } from "@/lib/module-access-data";
import { authorize } from "@/lib/mcp-auth";
import { PERMISSIONS } from "@/lib/profiles";

const FORA = ["campanhas", "automacoes", "nps", "questionarios", "questionarios_respostas", "relatorios", "conectores", "radar", "agenda"];

describe("núcleo do piloto com a lista real da plataforma", () => {
  it("as oito áreas fora do núcleo estão desligadas", () => {
    expect([...PLATFORM_OFF].sort()).toEqual(["agenda", "maquinas", "marketing", "mcp", "questionarios", "radar", "relatorios", "satisfacao"]);
  });
  it("o Dono ('*') perde exatamente as permissões dessas áreas e fica com as do núcleo", () => {
    const perms = applyModulePerms(["*"], platformAccess(OPEN_ACCESS));
    expect(perms.sort()).toEqual(PERMISSIONS.map((p) => p.key).filter((p) => !FORA.includes(p)).sort());
    for (const p of ["conversas", "clientes", "cerebro", "configuracoes", "equipe"]) {
      if (PERMISSIONS.some((x) => x.key === p)) expect(perms).toContain(p);
    }
  });
  it("Máquinas bloqueada no worker, mesmo com o banco em 'off' e sem linha em client_modules", async () => {
    h.tables = { clients: { data: { module_enforcement: "off" } }, client_modules: { data: [] } };
    expect(await moduleAllowed(CID, "maquinas", "teste")).toBe(false);
    expect((await getModuleAccessAdmin(CID)).disabled).toEqual(expect.arrayContaining([...PLATFORM_OFF]));
  });
  it("o endereço MCP não responde, nem para o Dono", async () => {
    h.tables = {
      clients: { data: { module_enforcement: "off" } }, client_modules: { data: [] }, naya_staff: { data: null },
      mcp_tokens: { data: { id: "t1", client_id: CID, user_id: "u1", user_name: "Ana", revoked_at: null, clients: { id: CID, slug: "demo", name: "Demo", demo: true } } },
      members: { data: { roles: { is_owner: true, perms: [] } } },
    };
    expect(await authorize(`ny_${"a".repeat(48)}`)).toBeNull();
  });
});
