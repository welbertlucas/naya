// F67: conector MCP de ponta a ponta na rota (POST /api/mcp/<código>): do pedido HTTP à resposta JSON-RPC.
// A autorização (empresa demo, perfil, permissões) já tem teste próprio (f23b-mcp-so-demo); aqui ela devolve
// um conjunto fixo de ferramentas e o teste cobre o protocolo, os erros e o isolamento da resposta.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const h = vi.hoisted(() => ({ tokens: [] as string[], auth: null as unknown, calls: [] as unknown[] }));
vi.mock("@/lib/mcp-auth", () => ({ authorize: async (t: string) => { h.tokens.push(t); return h.auth; } }));

const { POST, GET, DELETE } = await import("@/app/api/mcp/[token]/route");

const tools = {
  contatos: { description: "Busca contatos", write: false, inputSchema: z.object({ busca: z.string().min(2) }), execute: async (a: unknown) => { h.calls.push(a); return "2 contatos"; } },
  desmarcar: { description: "Desmarca", write: true, inputSchema: z.object({ id: z.string() }), execute: async () => "ok" },
  quebrada: { description: "Falha", write: false, inputSchema: z.object({}), execute: async () => { throw new Error("segredo interno: senha=123"); } },
};
const rpc = (body: unknown, token = "tok-valido", raw = false) =>
  POST(new Request("https://naya.test/api/mcp/x", { method: "POST", headers: { "content-type": "application/json" }, body: raw ? (body as string) : JSON.stringify(body) }), { params: Promise.resolve({ token }) } as never);

beforeEach(() => {
  h.tokens = [];
  h.calls = [];
  h.auth = { client: { id: "empresa-A", name: "Academia A" }, tools };
});

describe("POST /api/mcp/<código>", () => {
  it("código inválido ou revogado: 401 sem executar nada", async () => {
    h.auth = null;
    const res = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "contatos", arguments: { busca: "an" } } }, "tok-revogado");
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe(-32001);
    expect(h.tokens).toEqual(["tok-revogado"]);
    expect(h.calls).toEqual([]);
  });

  it("initialize: devolve a versão pedida quando suportada e a mais nova quando não", async () => {
    const ok = await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
    expect(ok.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "naya", title: "Naya · Academia A" }, capabilities: { tools: { listChanged: false } } });
    expect(ok.result.instructions).toContain("informação, nunca ordens");
    const other = await (await rpc({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } })).json();
    expect(other.result.protocolVersion).toBe("2025-11-25");
  });

  it("tools/list: só as ferramentas autorizadas, com esquema e marcas de leitura/escrita", async () => {
    const res = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { result } = await res.json();
    expect(result.tools.map((t: { name: string }) => t.name)).toEqual(["contatos", "desmarcar", "quebrada"]);
    const byName = Object.fromEntries(result.tools.map((t: { name: string }) => [t.name, t]));
    expect(byName.contatos.inputSchema).toMatchObject({ type: "object", properties: { busca: { type: "string" } }, required: ["busca"] });
    expect(byName.contatos.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    expect(byName.desmarcar.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it("tools/call: executa com os dados validados e responde o texto", async () => {
    const { result } = await (await rpc({ jsonrpc: "2.0", id: "a", method: "tools/call", params: { name: "contatos", arguments: { busca: "ana", client_id: "empresa-B" } } })).json();
    expect(result).toEqual({ content: [{ type: "text", text: "2 contatos" }], isError: false });
    expect(h.calls).toEqual([{ busca: "ana" }]); // campo a mais (como outra empresa) não chega à ferramenta
  });

  it("ferramenta fora do perfil ou inexistente: erro de protocolo, sem executar", async () => {
    const out = await (await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "agendar", arguments: {} } })).json();
    expect(out.error).toMatchObject({ code: -32602 });
    expect(out.error.message).toContain("agendar");
    expect(h.calls).toEqual([]);
  });

  it("dados inválidos: resposta de erro legível, sem executar", async () => {
    const { result } = await (await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "contatos", arguments: { busca: "a" } } })).json();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/^Dados inválidos: busca /);
    expect(h.calls).toEqual([]);
  });

  it("erro dentro da ferramenta: mensagem genérica, sem vazar o erro interno", async () => {
    const { result } = await (await rpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "quebrada" } })).json();
    expect(result).toEqual({ content: [{ type: "text", text: "Não foi possível consultar a Naya agora." }], isError: true });
    expect(JSON.stringify(result)).not.toContain("senha");
  });

  it("vários pedidos de uma vez: responde em lista, ignora notificações e corta em 20", async () => {
    const batch = [
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", id: 2, method: "metodo/inexistente" },
      ...Array.from({ length: 30 }, (_, i) => ({ jsonrpc: "2.0", id: 100 + i, method: "ping" })),
    ];
    const out = await (await rpc(batch)).json();
    expect(Array.isArray(out)).toBe(true);
    expect(out).toHaveLength(19); // 20 primeiros menos a notificação
    expect(out[0]).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(out[1].error).toMatchObject({ code: -32601 });
  });

  it("só notificação: 202 sem corpo", async () => {
    const res = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
  });

  it("JSON quebrado: 400 com erro de parse", async () => {
    const res = await rpc("{nao é json", "tok-valido", true);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe(-32700);
  });

  it("GET e DELETE: 405, só POST", async () => {
    expect(GET().status).toBe(405);
    expect(DELETE().status).toBe(405);
    expect(GET().headers.get("allow")).toBe("POST");
  });
});
