// Conector MCP: com um módulo desligado (enforcement = on) as ferramentas da área somem, mesmo para o Dono. Banco simulado.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Res = { data?: unknown; error?: unknown };
const chain = (res: () => Res) => {
  const p: unknown = new Proxy({}, { get: (_t, k) => (k === "then" ? (ok: (v: Res) => unknown) => Promise.resolve(res()).then(ok) : k === "maybeSingle" ? () => Promise.resolve(res()) : () => p) });
  return p;
};
const h = vi.hoisted(() => ({ tables: {} as Record<string, unknown>, shadow: [] as unknown[][] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/assistant-ai", () => ({
  toolSpecs: () => ({
    resumo: { perm: null, description: "r", inputSchema: {}, execute: async () => "" },
    buscar_contato: { perm: "clientes", description: "b", inputSchema: {}, execute: async () => "" },
    ver_agenda: { perm: "agenda", description: "v", inputSchema: {}, execute: async () => "" },
    agendar: { perm: "agenda", write: true, description: "a", inputSchema: {}, execute: async () => "" },
  }),
}));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => { h.shadow.push(["after"]); return Promise.resolve(fn()); } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => { h.shadow.push([fn, args.key, args.context]); return { data: true, error: null }; },
    from: (table: string) => {
      const base = chain(() => (h.tables[table] as Res) ?? { data: null }) as Record<string, unknown>;
      return new Proxy(base, { get: (_t, k) => (k === "update" ? () => chain(() => ({})) : (base as Record<string | symbol, unknown>)[k]) });
    },
  }),
}));
import { authorize } from "@/lib/mcp-auth";

const TOKEN = `ny_${"a".repeat(48)}`;
const CID = "11111111-1111-1111-1111-111111111111";
const base = () => ({
  mcp_tokens: { data: { id: "t1", client_id: CID, user_id: "u1", user_name: "Ana", revoked_at: null, clients: { id: CID, slug: "demo", name: "Demo", demo: true } } },
  members: { data: { roles: { is_owner: true, perms: [] } } }, naya_staff: { data: null },
});
const names = async () => Object.keys((await authorize(TOKEN))?.tools ?? {}).sort();
beforeEach(() => { h.tables = base(); h.shadow = []; });

describe("MCP e módulos desligados", () => {
  it("sem módulo desligado (ou 'off'): todas as ferramentas do perfil", async () => {
    expect(await names()).toEqual(["agendar", "buscar_contato", "resumo", "ver_agenda"]);
    h.tables.clients = { data: { module_enforcement: "off" } };
    h.tables.client_modules = { data: [{ module_key: "agenda", status: "disabled", valid_until: null }] };
    expect(await names()).toEqual(["agendar", "buscar_contato", "resumo", "ver_agenda"]);
  });
  it("'on' com a Agenda desligada: somem as ferramentas da Agenda, inclusive para o Dono, e as demais ficam", async () => {
    h.tables.clients = { data: { module_enforcement: "on" } };
    h.tables.client_modules = { data: [{ module_key: "agenda", status: "disabled", valid_until: null }] };
    expect(await names()).toEqual(["buscar_contato", "resumo"]);
  });
  it("'on' com a Agenda vencida (valid_until no passado): também some", async () => {
    h.tables.clients = { data: { module_enforcement: "on" } };
    h.tables.client_modules = { data: [{ module_key: "agenda", status: "enabled", valid_until: "2000-01-01T00:00:00Z" }] };
    expect(await names()).toEqual(["buscar_contato", "resumo"]);
  });
  it("'shadow': não remove nada e registra o bloqueio hipotético com o contexto do MCP", async () => {
    h.tables.clients = { data: { module_enforcement: "shadow" } };
    h.tables.client_modules = { data: [{ module_key: "agenda", status: "disabled", valid_until: null }] };
    expect(await names()).toEqual(["agendar", "buscar_contato", "resumo", "ver_agenda"]);
    await Promise.resolve();
    expect(h.shadow).toContainEqual(["module_gate", "agenda", "mcp:tools"]);
  });
  it("'on' com o módulo Naya via MCP desligado: o endereço para de funcionar, até para o Dono", async () => {
    h.tables.clients = { data: { module_enforcement: "on" } };
    h.tables.client_modules = { data: [{ module_key: "mcp", status: "disabled", valid_until: null }] };
    expect(await authorize(TOKEN)).toBeNull();
  });
  it("não conseguir ler o estado dos módulos não derruba o conector", async () => {
    h.tables.clients = { data: null, error: { message: "column clients.module_enforcement does not exist" } };
    expect(await names()).toEqual(["agendar", "buscar_contato", "resumo", "ver_agenda"]);
  });
});
