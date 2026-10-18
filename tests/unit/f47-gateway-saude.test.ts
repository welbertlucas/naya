// F47 (fatia 1): conferência periódica do estado das conexões do gateway. Banco em memória e fetch simulado: sem Evolution real, sem IA, sem envio de mensagem.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decrypt, encrypt } from "@/lib/secrets";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tables: new Map<string, Row[]>(),
  updates: [] as { table: string; patch: Row; channel: unknown }[],
  failWhen: null as null | ((table: string, op: string, hit: Row[]) => boolean),
  before: null as null | ((table: string, op: string) => void), // roda ANTES de cada consulta: permite simular outra gravação no meio
}));

function builder(table: string) {
  const rows = () => (h.tables.get(table) ?? h.tables.set(table, []).get(table)!);
  const st = { op: "select", patch: null as Row | null, filters: [] as ((r: Row) => boolean)[], order: "", limit: 1e9, head: false };
  const run = () => {
    h.before?.(table, st.op);
    let hit = rows().filter((r) => st.filters.every((f) => f(r)));
    if (st.order) hit = [...hit].sort((a, b) => String(a[st.order]).localeCompare(String(b[st.order])));
    hit = hit.slice(0, st.limit);
    if (h.failWhen?.(table, st.op, hit)) return { data: null, error: { code: "XX000" }, count: null };
    if (st.op === "update" && hit.length) { h.updates.push({ table, patch: st.patch!, channel: hit[0]?.channel_id ?? hit[0]?.id }); }
    if (st.op === "update") hit.forEach((r) => Object.assign(r, st.patch));
    return { data: st.head ? null : hit.map((r) => ({ ...r })), error: null, count: hit.length };
  };
  const q: Record<string, unknown> = {
    select: (_c?: string, o?: { head?: boolean }) => { st.head = !!o?.head; return q; },
    update: (p: Row) => { st.op = "update"; st.patch = p; return q; },
    eq: (c: string, v: unknown) => { st.filters.push((r) => r[c] === v); return q; },
    neq: (c: string, v: unknown) => { st.filters.push((r) => r[c] !== v); return q; },
    in: (c: string, v: unknown[]) => { st.filters.push((r) => v.includes(r[c])); return q; },
    order: (c: string) => { st.order = c; return q; },
    limit: (n: number) => { st.limit = n; return q; },
    maybeSingle: async () => { const r = run(); return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error }; },
    then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
  };
  return q;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));

const { gatewayBaseUrlFromEnv } = await import("@/lib/gateway/base-url");
const { checkGatewayConnections, classifyDriverFailure, GATEWAY_FAIL_REASONS, GATEWAY_CHECK_LIMIT, GATEWAY_CHECK_TIMEOUT_MS } = await import("@/lib/gateway/health");

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CH_A = "11111111-1111-4111-8111-111111111111", CH_B = "22222222-2222-4222-8222-222222222222";
const TOKEN_A = "token-da-instancia-a-0000001", TOKEN_B = "token-da-instancia-b-0000002";
const BASE_A = "http://gateway-a.local:8080", BASE_B = "http://gateway-b.local:8080";

// O que o "gateway" responde por instância: "open" | "connecting" | "close" | "down" (falha de rede) | "503" | "lixo" (resposta sem estado).
let gateway: Record<string, string>;
let calls: { url: string; method: string; apikey: string; signal: unknown }[];
let sideEffect: ((instance: string) => void) | null;
const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
  const url = String(input), instance = url.split("/").pop()!;
  calls.push({ url, method: String(init?.method), apikey: String((init?.headers as Record<string, string>)?.apikey), signal: init?.signal });
  sideEffect?.(instance);
  const s = gateway[instance] ?? "close";
  if (s === "down") throw new TypeError("fetch failed");
  if (s === "503") return new Response("indisponível", { status: 503 });
  return new Response(JSON.stringify(s === "lixo" ? {} : { instance: { instanceName: instance, state: s } }), { status: 200 });
});

const creds = (base: string, instance: string, token: string) => JSON.stringify({ baseUrl: base, instance, token });
type Seed = { client?: string; channel?: string; instance?: string; status?: string; mirror?: string; base?: string; token?: string; active?: boolean; kind?: string; secret?: string | null; ensaio?: boolean };
function seed(list: Seed[]) {
  h.tables.clear(); h.updates.length = 0; h.failWhen = null; h.before = null; calls = []; sideEffect = null; gateway = {};
  const inst: Row[] = [], chan: Row[] = [], sec: Row[] = [];
  list.forEach((s, i) => {
    const client = s.client ?? A, channel = s.channel ?? `ch-${i}`, instance = s.instance ?? `inst-${i}`;
    inst.push({ client_id: client, channel_id: channel, driver: "evolution", instance_name: instance, status: s.status ?? "conectado", connected_at: null, created_at: `2026-10-01T00:00:${String(i).padStart(2, "0")}Z` });
    chan.push({ id: channel, client_id: client, kind: s.kind ?? "whatsapp_gateway", active: s.active ?? true, status: s.mirror ?? (s.status === "conectado" || s.status === undefined ? "conectado" : "desconectado"), settings: s.ensaio ? { f44_ensaio: true } : {} });
    if (s.secret !== null) sec.push({ client_id: client, owner_kind: "channel", owner_id: channel, name: "bot_token", value_enc: s.secret ?? encrypt(creds(s.base ?? BASE_A, instance, s.token ?? TOKEN_A)) });
  });
  h.tables.set("gateway_instances", inst); h.tables.set("channels", chan); h.tables.set("secrets", sec);
}
const inst = (channel: string) => h.tables.get("gateway_instances")!.find((r) => r.channel_id === channel)!;
const chan = (channel: string) => h.tables.get("channels")!.find((r) => r.id === channel)!;

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("F47: divergência de estado é corrigida só com o estado confirmado pelo gateway", () => {
  it("gateway diz conectado, o salvo diz desconectado: grava a instância (com connected_at) e o espelho", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "desconectado" }]); gateway["inst-a"] = "open";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 1, failed: 0, concurrent: 0 });
    expect(inst(CH_A)).toMatchObject({ status: "conectado", connected_at: expect.any(String) });
    expect(chan(CH_A).status).toBe("conectado");
  });
  it("gateway diz desconectado (sessão caiu e o evento se perdeu): instância e espelho passam a desconectado", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "conectado" }]); gateway["inst-a"] = "close";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 1, failed: 0, concurrent: 0 });
    expect(inst(CH_A).status).toBe("desconectado");
    expect(chan(CH_A).status).toBe("desconectado");
  });
  it("só o espelho divergiu (instância já certa): corrige o espelho a partir da instância, que é a fonte da verdade", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "conectado", mirror: "desconectado" }]); gateway["inst-a"] = "open";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 1 });
    expect(chan(CH_A).status).toBe("conectado");
    expect(h.updates.map((u) => u.table)).toEqual(["channels"]); // a instância não foi regravada
  });
  it("tudo igual: não grava nada", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "conectado" }]); gateway["inst-a"] = "open";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 0, failed: 0, concurrent: 0 });
    expect(h.updates).toEqual([]);
  });
  it("conectando e estado desconhecido não alteram nada (só o confirmado é gravado)", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "conectado" }, { channel: CH_B, instance: "inst-b", status: "conectado" }]);
    gateway["inst-a"] = "connecting"; gateway["inst-b"] = "lixo";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 2, corrected: 0, failed: 0, concurrent: 0 });
    expect(inst(CH_A).status).toBe("conectado"); expect(inst(CH_B).status).toBe("conectado");
    expect(h.updates).toEqual([]);
  });
  it("aguardando_qr com o gateway ainda 'fechado': não troca para desconectado (não atrapalha quem está lendo o QR)", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "aguardando_qr", mirror: "desconectado" }]); gateway["inst-a"] = "close";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 0, failed: 0, concurrent: 0 });
    expect(inst(CH_A).status).toBe("aguardando_qr");
  });
  it("estado 'erro' antigo é corrigido quando o gateway volta a responder", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "erro", mirror: "erro" }]); gateway["inst-a"] = "open";
    expect(await checkGatewayConnections()).toMatchObject({ corrected: 1 });
    expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado");
  });
});

describe("F47: gateway indisponível NÃO é desconexão confirmada, e uma instância ruim não para as outras", () => {
  for (const [nome, estado] of [["sem resposta (rede/tempo esgotado)", "down"], ["HTTP 503", "503"]] as const) {
    it(`${nome}: não altera o estado salvo, conta a falha e segue`, async () => {
      seed([{ channel: CH_A, instance: "inst-a", status: "conectado" }, { channel: CH_B, instance: "inst-b", status: "desconectado" }]);
      gateway["inst-a"] = estado; gateway["inst-b"] = "open";
      expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 1, failed: 1, concurrent: 0 });
      expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado"); // intacto
      expect(inst(CH_B).status).toBe("conectado"); // a outra foi conferida normalmente
    });
  }
  it("credencial ausente ou ilegível: conta como falha, não mexe no estado e as outras seguem", async () => {
    seed([{ channel: "ch-0", instance: "inst-0", secret: null }, { channel: "ch-1", instance: "inst-1", secret: "isto-nao-abre" }, { channel: "ch-2", instance: "inst-2", status: "desconectado" }]);
    gateway["inst-2"] = "open";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 1, failed: 2, concurrent: 0 });
    expect(inst("ch-0").status).toBe("conectado"); expect(inst("ch-1").status).toBe("conectado");
    expect(calls).toHaveLength(1); // nem consultou as sem credencial
  });
  it("credencial de OUTRA instância (nome diferente): não consulta e conta como falha", async () => {
    seed([{ channel: CH_A, instance: "inst-a", secret: encrypt(creds(BASE_A, "outra-instancia", TOKEN_A)) }]);
    expect(await checkGatewayConnections()).toMatchObject({ checked: 0, failed: 1 });
    expect(calls).toEqual([]);
  });
  it("erro ao gravar numa instância: só ela falha, as outras continuam", async () => {
    seed([{ channel: "ch-0", instance: "inst-0", status: "desconectado" }, { channel: "ch-1", instance: "inst-1", status: "desconectado" }]);
    gateway["inst-0"] = "open"; gateway["inst-1"] = "open";
    h.failWhen = (t, op, hit) => t === "gateway_instances" && op === "update" && hit.some((r) => r.channel_id === "ch-0");
    expect(await checkGatewayConnections()).toMatchObject({ checked: 2, corrected: 1, failed: 1, concurrent: 0 });
    expect(inst("ch-0").status).toBe("desconectado"); expect(inst("ch-1").status).toBe("conectado");
  });
  it("erro ao LISTAR as instâncias: lança (a rota registra no batimento sem derrubar a rodada)", async () => {
    seed([{ channel: CH_A }]); h.failWhen = (t) => t === "gateway_instances";
    await expect(checkGatewayConnections()).rejects.toThrow(/listar instâncias/);
  });
  it("sem nenhuma instância: tudo zero e nenhuma chamada ao gateway", async () => {
    seed([]);
    expect(await checkGatewayConnections()).toMatchObject({ checked: 0, corrected: 0, failed: 0, concurrent: 0 });
    expect(calls).toEqual([]);
  });
});

describe("F47: concorrência com o webhook de conexão (resposta antiga nunca sobrescreve o estado mais novo)", () => {
  it("o webhook grava 'desconectado' enquanto a consulta ainda vai responder 'conectado': a resposta antiga é descartada", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "desconectado" }]); gateway["inst-a"] = "open";
    // O webhook (handleConnectionSignal -> syncGatewayStatus) grava no meio da consulta: instância e espelho como "erro".
    sideEffect = () => { inst(CH_A).status = "erro"; chan(CH_A).status = "erro"; };
    expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 0, failed: 0, concurrent: 1 });
    expect(inst(CH_A).status).toBe("erro"); // não foi sobrescrito
    expect(chan(CH_A).status).toBe("erro");
    expect(h.updates).toEqual([]);
  });
  it("sem concorrência a mesma consulta é aplicada (a diferença é só o estado ter mudado no meio)", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "desconectado" }]); gateway["inst-a"] = "open";
    expect(await checkGatewayConnections()).toMatchObject({ corrected: 1, concurrent: 0 });
  });
  it("duas rodadas ao mesmo tempo sobre a mesma instância: só uma grava, a outra é descartada e o resultado final é o confirmado", async () => {
    seed([{ channel: CH_A, instance: "inst-a", status: "desconectado" }]); gateway["inst-a"] = "open";
    const [x, y] = await Promise.all([checkGatewayConnections(), checkGatewayConnections()]);
    expect(x.corrected + y.corrected).toBe(1);
    expect(x.concurrent + y.concurrent).toBe(1);
    expect(inst(CH_A).status).toBe("conectado"); expect(chan(CH_A).status).toBe("conectado");
    expect(h.updates.filter((u) => u.table === "gateway_instances")).toHaveLength(1);
  });
});

describe("F47: isolamento entre empresas", () => {
  it("cada instância é consultada só com a própria credencial; escritas só nas linhas da própria empresa", async () => {
    seed([
      { client: A, channel: CH_A, instance: "inst-a", status: "desconectado", base: BASE_A, token: TOKEN_A },
      { client: B, channel: CH_B, instance: "inst-b", status: "conectado", base: BASE_B, token: TOKEN_B },
    ]);
    gateway["inst-a"] = "open"; gateway["inst-b"] = "close";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 2, corrected: 2, failed: 0, concurrent: 0 });
    const a = calls.find((c) => c.url.includes("inst-a"))!, b = calls.find((c) => c.url.includes("inst-b"))!;
    expect(a.url.startsWith(BASE_A)).toBe(true); expect(a.apikey).toBe(TOKEN_A);
    expect(b.url.startsWith(BASE_B)).toBe(true); expect(b.apikey).toBe(TOKEN_B);
    expect(inst(CH_A).status).toBe("conectado"); expect(inst(CH_B).status).toBe("desconectado"); // cada resposta só mexeu na sua empresa
  });
  it("credencial de uma empresa nunca é usada para a instância de outra (secret é buscado por client_id + canal)", async () => {
    seed([{ client: A, channel: CH_A, instance: "inst-a", status: "desconectado", secret: null }]);
    h.tables.get("secrets")!.push({ client_id: B, owner_kind: "channel", owner_id: CH_A, name: "bot_token", value_enc: encrypt(creds(BASE_B, "inst-a", TOKEN_B)) }); // da empresa B, mesmo canal
    expect(await checkGatewayConnections()).toMatchObject({ checked: 0, failed: 1 });
    expect(calls).toEqual([]);
  });
  it("canal inativo, de outro tipo ou de outra empresa que a instância não é conferido", async () => {
    seed([{ channel: "ch-inativo", active: false }, { channel: "ch-oficial", kind: "whatsapp" }, { channel: "ch-ok", status: "desconectado" }]);
    h.tables.get("channels")!.push({ id: "ch-cruzado", client_id: B, kind: "whatsapp_gateway", active: true, status: "conectado" });
    h.tables.get("gateway_instances")!.push({ client_id: A, channel_id: "ch-cruzado", driver: "evolution", instance_name: "inst-x", status: "conectado", connected_at: null, created_at: "2026-10-02T00:00:00Z" }); // instância da A apontando para canal da B
    gateway["inst-2"] = "open";
    expect(await checkGatewayConnections()).toMatchObject({ checked: 1, corrected: 1, failed: 0 });
    expect(calls).toHaveLength(1);
    expect(chan("ch-cruzado").status).toBe("conectado"); // intacto
  });
});

describe("F47: só consulta — nunca envia mensagem, gera QR, desconecta nem chama IA", () => {
  it("todas as chamadas ao gateway são GET em /instance/connectionState/<instância>, com tempo limite", async () => {
    seed([{ channel: "ch-0", instance: "inst-0", status: "desconectado" }, { channel: "ch-1", instance: "inst-1", status: "conectado" }]);
    gateway["inst-0"] = "open"; gateway["inst-1"] = "close";
    await checkGatewayConnections();
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.method).toBe("GET");
      expect(c.url).toMatch(/\/instance\/connectionState\/inst-[01]$/);
      expect(c.signal).toBeInstanceOf(AbortSignal); // tempo limite por consulta
    }
    expect(GATEWAY_CHECK_TIMEOUT_MS).toBe(4000);
    expect(calls.some((c) => /sendText|sendMedia|sendWhatsAppAudio|sendPresence|connect\/|logout|webhook|instance\/create/i.test(c.url))).toBe(false);
  });
  it("o código novo não importa o núcleo de mensagens, o SDK de IA nem os adaptadores de canal", () => {
    for (const file of ["src/lib/gateway/health.ts", "src/lib/gateway/disconnected-view.ts"]) {
      const code = readFileSync(join(process.cwd(), file), "utf8").replace(/\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/from "@\/lib\/(core|ai|channels)|from "ai"|@ai-sdk|@anthropic-ai|openai|sendText|sendVoice|\.connect\(|\.logout\(|setWebhook|createInstance/);
      expect(code, file).not.toMatch(/process\.env/);
    }
  });
});

describe("F47: limite por rodada", () => {
  it(`acima de ${GATEWAY_CHECK_LIMIT} instâncias confere só as primeiras e avisa no log`, async () => {
    seed(Array.from({ length: GATEWAY_CHECK_LIMIT + 1 }, (_, i) => ({ channel: `ch-${String(i).padStart(3, "0")}`, instance: `inst-${i}`, status: "conectado" })));
    for (let i = 0; i <= GATEWAY_CHECK_LIMIT; i++) gateway[`inst-${i}`] = "open";
    expect((await checkGatewayConnections()).checked).toBe(GATEWAY_CHECK_LIMIT);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(`mais de ${GATEWAY_CHECK_LIMIT}`));
  });
});

// ───── Observabilidade: motivos agregados das falhas (só contagem por categoria; soma = failed) ─────
type Mocked = { mock: { calls: unknown[][] } };
const sumReasons = (r: { reasons: Record<string, number | undefined> }) => Object.values(r.reasons).reduce<number>((a, b) => a + (b ?? 0), 0);
const logs = () => [console.warn, console.error, console.info].flatMap((f) => (f as unknown as Mocked).mock.calls).map((c) => c.map(String).join(" "));

describe("F47: classificação pura do erro do driver (textos reais do evolution.ts)", () => {
  it.each([
    ["O gateway do WhatsApp não respondeu", "sem_resposta"],
    ["Gateway do WhatsApp: HTTP 401", "http_401"], ["Gateway do WhatsApp: HTTP 403", "http_403"], ["Gateway do WhatsApp: HTTP 404", "http_404"],
    ["Gateway do WhatsApp: HTTP 500", "http_5xx"], ["Gateway do WhatsApp: HTTP 503", "http_5xx"], ["Gateway do WhatsApp: HTTP 429", "http_outro"], ["Gateway do WhatsApp: HTTP 400", "http_outro"],
    ["Resposta inválida do gateway do WhatsApp", "resposta_invalida"], ["Resposta do gateway do WhatsApp grande demais", "resposta_invalida"],
    ["Credencial do gateway inválida", "erro_consulta"], ["qualquer texto novo", "erro_consulta"], ["", "erro_consulta"],
  ] as const)("%s -> %s", (texto, categoria) => { expect(classifyDriverFailure(texto)).toBe(categoria); });
  it("toda categoria devolvida existe na lista fixa", () => {
    for (const t of ["x", "Gateway do WhatsApp: HTTP 418", "O gateway do WhatsApp não respondeu"]) expect(GATEWAY_FAIL_REASONS).toContain(classifyDriverFailure(t));
  });
});

describe("F47: cada falha entra em reasons exatamente uma vez, e a soma é igual a failed", () => {
  beforeEach(() => { vi.spyOn(console, "info").mockImplementation(() => undefined); });

  it("sem resposta (rede/tempo esgotado) e HTTP 401/403/404/503/429: uma categoria cada", async () => {
    seed([0, 1, 2, 3, 4, 5].map((i) => ({ instance: `inst-${i}` })));
    const status: Record<string, number> = { "inst-1": 401, "inst-2": 403, "inst-3": 404, "inst-4": 503, "inst-5": 429 };
    fetchMock.mockImplementation(async (input: unknown) => {
      const i = String(input).split("/").pop()!;
      if (i === "inst-0") throw new TypeError("fetch failed https://segredo.local");
      return new Response("x", { status: status[i] });
    });
    const r = await checkGatewayConnections();
    expect(r).toMatchObject({ checked: 0, corrected: 0, failed: 6, concurrent: 0 });
    expect(r.reasons).toEqual({ sem_resposta: 1, http_401: 1, http_403: 1, http_404: 1, http_5xx: 1, http_outro: 1 });
    expect(sumReasons(r)).toBe(r.failed);
  });
  it("tempo esgotado (AbortError/TimeoutError) também é sem_resposta", async () => {
    seed([{ instance: "inst-0" }]);
    fetchMock.mockImplementation(async () => { throw new DOMException("The operation timed out", "TimeoutError"); });
    expect((await checkGatewayConnections()).reasons).toEqual({ sem_resposta: 1 });
  });
  it("resposta inválida (200 sem JSON) conta como resposta_invalida", async () => {
    seed([{ instance: "inst-0" }]);
    fetchMock.mockImplementation(async () => new Response("<html>não é json</html>", { status: 200 }));
    const r = await checkGatewayConnections();
    expect(r.reasons).toEqual({ resposta_invalida: 1 }); expect(r.failed).toBe(1);
  });
  it("credencial ausente, ilegível e de outro nome de instância: três categorias distintas, sem consultar o gateway", async () => {
    seed([{ channel: "ch-0", instance: "inst-0", secret: null }, { channel: "ch-1", instance: "inst-1", secret: "isto-nao-abre" }, { channel: "ch-2", instance: "inst-2", secret: encrypt(creds(BASE_A, "outra", TOKEN_A)) }]);
    const r = await checkGatewayConnections();
    expect(r).toMatchObject({ checked: 0, failed: 3 });
    expect(r.reasons).toEqual({ credencial_ausente: 1, credencial_ilegivel: 1, instancia_divergente: 1 });
    expect(sumReasons(r)).toBe(3); expect(calls).toEqual([]);
  });
  it("erro ao gravar: erro_gravacao (uma vez), o estado não muda e as outras instâncias seguem", async () => {
    seed([{ channel: "ch-0", instance: "inst-0", status: "desconectado" }, { channel: "ch-1", instance: "inst-1", status: "desconectado" }]);
    gateway["inst-0"] = "open"; gateway["inst-1"] = "open";
    h.failWhen = (t, op, hit) => t === "gateway_instances" && op === "update" && hit.some((x) => x.channel_id === "ch-0");
    const r = await checkGatewayConnections();
    expect(r).toMatchObject({ checked: 2, corrected: 1, failed: 1, concurrent: 0 });
    expect(r.reasons).toEqual({ erro_gravacao: 1 }); expect(sumReasons(r)).toBe(r.failed);
    expect(inst("ch-0").status).toBe("desconectado"); expect(inst("ch-1").status).toBe("conectado");
  });
  it("exceção inesperada (fora do driver): erro_consulta uma vez, a rodada continua e o texto da exceção não vaza", async () => {
    seed([{ channel: "ch-0", instance: "inst-0" }, { channel: "ch-1", instance: "inst-1", status: "desconectado" }]);
    gateway["inst-1"] = "open";
    h.failWhen = (t, _op, hit) => { if (t === "secrets" && hit.some((x) => x.owner_id === "ch-0")) throw new Error("explodiu: http://interno.local/?token=SEGREDO123 5511999990000"); return false; };
    const r = await checkGatewayConnections();
    expect(r.reasons).toEqual({ erro_consulta: 1 }); expect(r).toMatchObject({ checked: 1, corrected: 1, failed: 1 });
    expect(inst("ch-1").status).toBe("conectado"); expect(inst("ch-0").status).toBe("conectado");
    expect(JSON.stringify(r) + logs().join("\n")).not.toMatch(/SEGREDO123|interno\.local|5511999990000|explodiu/);
  });
  it("soma de reasons = failed numa mistura de sucessos e falhas", async () => {
    seed([{ channel: "ch-0", instance: "inst-0" }, { channel: "ch-1", instance: "inst-1", secret: null }, { channel: "ch-2", instance: "inst-2" }, { channel: "ch-3", instance: "inst-3", secret: "lixo" }, { channel: "ch-4", instance: "inst-4" }]);
    gateway["inst-0"] = "open"; gateway["inst-2"] = "503"; gateway["inst-4"] = "down";
    const r = await checkGatewayConnections();
    expect(r).toMatchObject({ checked: 1, failed: 4 });
    expect(sumReasons(r)).toBe(r.failed);
  });
  it("sem falhas: reasons vem vazio e os quatro contadores seguem iguais", async () => {
    seed([{ status: "desconectado" }]); gateway["inst-0"] = "open";
    expect(await checkGatewayConnections()).toEqual({ checked: 1, corrected: 1, failed: 0, concurrent: 0, urlUpdated: 0, reasons: {} });
  });
});

describe("F47: falha de comunicação não altera o estado salvo", () => {
  it("todas as categorias de falha deixam instância e espelho como estavam (nenhuma gravação)", async () => {
    seed([
      { channel: "ch-0", instance: "inst-0" }, { channel: "ch-1", instance: "inst-1" }, { channel: "ch-2", instance: "inst-2" },
      { channel: "ch-3", instance: "inst-3", secret: null }, { channel: "ch-4", instance: "inst-4", secret: "lixo" },
    ]);
    gateway["inst-0"] = "down"; gateway["inst-1"] = "503"; gateway["inst-2"] = "lixo";
    const r = await checkGatewayConnections();
    expect(r).toMatchObject({ checked: 1, failed: 4 }); // "lixo" = resposta 200 sem estado: consulta respondeu, estado desconhecido, nada gravado
    expect(h.updates).toEqual([]);
    for (let i = 0; i < 5; i++) { expect(inst(`ch-${i}`).status).toBe("conectado"); expect(chan(`ch-${i}`).status).toBe("conectado"); }
  });
  it("falhas repetidas em muitas rodadas seguidas continuam sem desconectar nada", async () => {
    seed([{ channel: "ch-0", instance: "inst-0", status: "conectado" }]); gateway["inst-0"] = "down";
    for (let i = 0; i < 10; i++) await checkGatewayConnections();
    expect(h.updates).toEqual([]); expect(inst("ch-0").status).toBe("conectado");
  });
});

describe("F47: logs sem ruído repetido e sem dado sensível", () => {
  beforeEach(() => { vi.resetModules(); vi.spyOn(console, "info").mockImplementation(() => undefined); });
  const fresh = async () => (await import("@/lib/gateway/health")).checkGatewayConnections;
  const porInstancia = () => logs().filter((l) => l.startsWith("gateway-saude: falha na conferência"));
  const resumos = () => logs().filter((l) => /falha\(s\) na rodada/.test(l));

  it("a mesma falha na mesma instância: uma linha por instância; a linha-resumo sai em toda rodada com falha", async () => {
    const check = await fresh();
    seed([{ channel: "ch-0", instance: "inst-0" }]); gateway["inst-0"] = "down";
    await check(); await check(); await check();
    expect(porInstancia()).toHaveLength(1);
    expect(resumos()).toHaveLength(3);
    expect(resumos()[0]).toContain('"sem_resposta":1');
  });
  it("mudou a categoria da instância: a linha por instância sai de novo", async () => {
    const check = await fresh();
    seed([{ channel: "ch-0", instance: "inst-0" }]); gateway["inst-0"] = "down";
    await check(); gateway["inst-0"] = "503"; await check(); await check();
    expect(porInstancia()).toHaveLength(2);
    expect(porInstancia()[1]).toContain("http_5xx");
  });
  it("voltou a responder: registra a volta uma vez, e uma falha nova depois é logada de novo", async () => {
    const check = await fresh();
    seed([{ channel: "ch-0", instance: "inst-0" }]); gateway["inst-0"] = "down";
    await check(); gateway["inst-0"] = "open"; await check(); await check();
    expect(logs().filter((l) => l.includes("voltou a responder"))).toHaveLength(1);
    gateway["inst-0"] = "down"; await check();
    expect(porInstancia()).toHaveLength(2);
  });
  it("rodada sem falha não escreve linha-resumo", async () => {
    const check = await fresh();
    seed([{ channel: "ch-0", instance: "inst-0" }]); gateway["inst-0"] = "open";
    await check(); expect(resumos()).toHaveLength(0);
  });
  it("nenhum log nem o resultado traz URL, token, nome de instância, texto de erro do driver ou chave", async () => {
    const check = await fresh();
    seed([{ channel: "ch-0", instance: "inst-segredo-0", base: BASE_A, token: TOKEN_A }, { channel: "ch-1", instance: "inst-segredo-1", secret: "lixo" }]);
    gateway["inst-segredo-0"] = "503";
    const r = await check();
    const tudo = JSON.stringify(r) + "\n" + logs().join("\n");
    for (const proibido of [BASE_A, "gateway-a.local", TOKEN_A, "inst-segredo-0", "inst-segredo-1", "apikey", "Gateway do WhatsApp: HTTP"]) expect(tudo).not.toContain(proibido);
    expect(Object.keys(r.reasons).every((k) => (GATEWAY_FAIL_REASONS as readonly string[]).includes(k))).toBe(true);
    expect(Object.values(r.reasons).every((v) => Number.isInteger(v))).toBe(true);
  });
});

// ───── Endereço do gateway: a credencial acompanha o GATEWAY_BASE_URL atual (só o baseUrl; sem tocar em estado, instância, token ou webhook) ─────
const NEW_BASE = "https://novo-gateway.exemplo.test";
const secretRow = (channel: string) => h.tables.get("secrets")!.find((r) => r.owner_id === channel && r.name === "bot_token")!;
const credOf = (channel: string) => JSON.parse(decrypt(secretRow(channel).value_enc as string)!) as Record<string, unknown>;
const secretWrites = () => h.updates.filter((u) => u.table === "secrets");
const baseLogs = () => logs().join("\n");

describe("F47: gatewayBaseUrlFromEnv (mesma regra do provisionamento)", () => {
  it.each([
    [{ GATEWAY_BASE_URL: "http://127.0.0.1:8080/" }, "http://127.0.0.1:8080"],
    [{ GATEWAY_BASE_URL: "  https://g.exemplo.test//  " }, "https://g.exemplo.test"],
    [{ GATEWAY_BASE_URL: "gateway" }, null], [{ GATEWAY_BASE_URL: "ftp://g.exemplo.test" }, null], [{ GATEWAY_BASE_URL: "" }, null], [{}, null],
  ] as const)("%j -> %s", (env, esperado) => { expect(gatewayBaseUrlFromEnv(env)).toBe(esperado); });
});

describe("F47: a credencial acompanha o GATEWAY_BASE_URL atual", () => {
  beforeEach(() => { vi.spyOn(console, "info").mockImplementation(() => undefined); });
  const comExtra = (instance: string, extra: Record<string, unknown>) => encrypt(JSON.stringify({ baseUrl: BASE_A, instance, token: TOKEN_A, ...extra }));

  it("endereço diferente: troca SÓ o baseUrl (token, instância e campos extras ficam), consulta já no endereço novo e não toca em estado nem no webhook", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", `${NEW_BASE}/`);
    seed([{ channel: "ch-0", instance: "inst-0", secret: comExtra("inst-0", { extra: "fica" }) }]);
    h.tables.get("secrets")!.push({ client_id: A, owner_kind: "channel", owner_id: "ch-0", name: "webhook_secret", value_enc: encrypt("segredo-do-webhook-com-mais-de-24-caracteres") });
    const hook = String(h.tables.get("secrets")!.find((r) => r.name === "webhook_secret")!.value_enc);
    gateway["inst-0"] = "open";
    const r = await checkGatewayConnections();
    expect(r).toEqual({ checked: 1, corrected: 0, failed: 0, concurrent: 0, urlUpdated: 1, reasons: {} });
    expect(credOf("ch-0")).toEqual({ baseUrl: NEW_BASE, instance: "inst-0", token: TOKEN_A, extra: "fica" });
    expect(secretWrites()).toHaveLength(1);
    expect(String(h.tables.get("secrets")!.find((x) => x.name === "webhook_secret")!.value_enc)).toBe(hook); // webhook_secret intacto
    expect(h.updates.filter((u) => u.table !== "secrets")).toEqual([]); // nenhum estado de instância ou canal mudou
    expect(calls).toHaveLength(1);
    expect(calls[0].url.startsWith(NEW_BASE)).toBe(true); // a mesma rodada já consulta o endereço novo
    expect(calls.every((c) => c.method === "GET" && /\/instance\/connectionState\//.test(c.url))).toBe(true); // sem criar instância, webhook, QR nem logout
    expect(baseLogs()).not.toContain("novo-gateway"); expect(baseLogs()).not.toContain(TOKEN_A);
  });
  it("endereço já igual (inclusive com barra no fim na variável): nenhuma gravação e nenhuma leitura extra da credencial", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", `${BASE_A}/`);
    seed([{ channel: "ch-0", instance: "inst-0", base: BASE_A }]); gateway["inst-0"] = "open";
    let leituras = 0; h.before = (t, op) => { if (t === "secrets" && op === "select") leituras++; };
    const r = await checkGatewayConnections();
    expect(r.urlUpdated).toBe(0); expect(secretWrites()).toEqual([]);
    expect(leituras).toBe(1); // só a leitura normal da credencial: a troca do endereço nem é tentada
  });
  it("sem GATEWAY_BASE_URL, ou com valor inválido: nenhuma credencial é tocada", async () => {
    for (const valor of ["", "lixo", "ftp://x.exemplo.test"]) {
      vi.stubEnv("GATEWAY_BASE_URL", valor);
      seed([{ channel: "ch-0", instance: "inst-0", base: BASE_A }]); gateway["inst-0"] = "open";
      const antes = String(secretRow("ch-0").value_enc);
      expect((await checkGatewayConnections()).urlUpdated).toBe(0);
      expect(String(secretRow("ch-0").value_enc)).toBe(antes); expect(calls[0].url.startsWith(BASE_A)).toBe(true);
    }
  });
  it("credencial ilegível: não repara, não grava e conta só como credencial_ilegivel", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0", secret: "isto-nao-abre" }]);
    const r = await checkGatewayConnections();
    expect(r).toMatchObject({ failed: 1, urlUpdated: 0 }); expect(r.reasons).toEqual({ credencial_ilegivel: 1 });
    expect(secretRow("ch-0").value_enc).toBe("isto-nao-abre"); expect(secretWrites()).toEqual([]); expect(calls).toEqual([]);
  });
  it("credencial ausente: não cria credencial nem instância implicitamente", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0", secret: null }]);
    const r = await checkGatewayConnections();
    expect(r.reasons).toEqual({ credencial_ausente: 1 });
    expect(h.tables.get("secrets")).toEqual([]); expect(h.updates).toEqual([]); expect(calls).toEqual([]);
  });
  it("credencial de OUTRA instância (nome diferente): não atualiza e conta como instancia_divergente", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0", secret: encrypt(creds(BASE_A, "outra", TOKEN_A)) }]);
    const antes = String(secretRow("ch-0").value_enc);
    const r = await checkGatewayConnections();
    expect(r.reasons).toEqual({ instancia_divergente: 1 }); expect(String(secretRow("ch-0").value_enc)).toBe(antes); expect(secretWrites()).toEqual([]);
  });
  it("canal de ensaio: o endereço local da credencial NÃO é trocado (e a conferência segue normal)", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0", base: BASE_A, ensaio: true }]); gateway["inst-0"] = "open";
    const antes = String(secretRow("ch-0").value_enc);
    const r = await checkGatewayConnections();
    expect(r).toMatchObject({ checked: 1, urlUpdated: 0 }); expect(String(secretRow("ch-0").value_enc)).toBe(antes);
    expect(calls[0].url.startsWith(BASE_A)).toBe(true);
  });
  it("só a credencial do canal processado muda: segredo de outro canal e de outra empresa ficam como estão", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0", client: A }, { channel: "ch-1", instance: "inst-1", client: B, secret: null }]);
    h.tables.get("secrets")!.push({ client_id: B, owner_kind: "channel", owner_id: "ch-fora", name: "bot_token", value_enc: encrypt(creds(BASE_A, "fora", TOKEN_B)) });
    const fora = String(h.tables.get("secrets")!.find((r) => r.owner_id === "ch-fora")!.value_enc);
    gateway["inst-0"] = "open";
    await checkGatewayConnections();
    expect(credOf("ch-0").baseUrl).toBe(NEW_BASE);
    expect(String(h.tables.get("secrets")!.find((r) => r.owner_id === "ch-fora")!.value_enc)).toBe(fora);
    expect(secretWrites()).toHaveLength(1);
  });
  it("gateway inacessível depois da troca: a credencial já tem o endereço novo, mas o estado do canal NÃO muda pela falha de comunicação", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0", status: "conectado" }]); gateway["inst-0"] = "down";
    const r = await checkGatewayConnections();
    expect(r).toMatchObject({ checked: 0, failed: 1, urlUpdated: 1 }); expect(r.reasons).toEqual({ sem_resposta: 1 });
    expect(credOf("ch-0").baseUrl).toBe(NEW_BASE);
    expect(inst("ch-0").status).toBe("conectado"); expect(chan("ch-0").status).toBe("conectado");
    expect(h.updates.filter((u) => u.table !== "secrets")).toEqual([]);
  });
  it("trocar o endereço não justifica marcar conectado: o estado só muda se o gateway responder e a regra da F47 mandar", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0", status: "desconectado" }]); gateway["inst-0"] = "connecting";
    await checkGatewayConnections();
    expect(inst("ch-0").status).toBe("desconectado"); expect(h.updates.filter((u) => u.table !== "secrets")).toEqual([]);
    gateway["inst-0"] = "open"; await checkGatewayConnections();
    expect(inst("ch-0").status).toBe("conectado"); // resposta válida + regra atual
  });
  it("falha ao gravar a credencial: erro_endereco (uma vez), nada vaza, a credencial antiga continua e o gateway não é consultado", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0" }, { channel: "ch-1", instance: "inst-1", status: "desconectado" }]);
    gateway["inst-1"] = "open";
    const antes = String(secretRow("ch-0").value_enc);
    h.failWhen = (t, op, hit) => t === "secrets" && op === "update" && hit.some((x) => x.owner_id === "ch-0");
    const r = await checkGatewayConnections();
    expect(r.reasons).toEqual({ erro_endereco: 1 }); expect(r.failed).toBe(1); expect(sumReasons(r)).toBe(r.failed);
    expect(String(secretRow("ch-0").value_enc)).toBe(antes);
    expect(calls.some((c) => c.url.endsWith("/inst-0"))).toBe(false); // a instância cuja troca falhou não foi consultada
    expect(inst("ch-1").status).toBe("conectado"); // a outra instância foi conferida normalmente (credencial dela trocada e estado corrigido)
    expect(baseLogs()).not.toMatch(/novo-gateway|XX000/);
  });
  it("gravação concorrente na credencial (provisionamento no meio): nada é sobrescrito, conta como concorrente e a rodada não falha", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0" }]); gateway["inst-0"] = "open";
    const outra = encrypt(creds("https://gravado-no-meio.exemplo.test", "inst-0", TOKEN_B));
    let fired = false;
    h.before = (t, op) => { if (t === "secrets" && op === "update" && !fired) { fired = true; secretRow("ch-0").value_enc = outra; } };
    const r = await checkGatewayConnections();
    expect(fired).toBe(true);
    expect(r).toEqual({ checked: 0, corrected: 0, failed: 0, concurrent: 1, urlUpdated: 0, reasons: {} });
    expect(secretRow("ch-0").value_enc).toBe(outra); expect(calls).toEqual([]);
  });
  it("duas rodadas seguidas: a segunda já encontra o endereço certo e não regrava", async () => {
    vi.stubEnv("GATEWAY_BASE_URL", NEW_BASE);
    seed([{ channel: "ch-0", instance: "inst-0" }]); gateway["inst-0"] = "open";
    await checkGatewayConnections(); const depois = String(secretRow("ch-0").value_enc);
    expect((await checkGatewayConnections()).urlUpdated).toBe(0);
    expect(String(secretRow("ch-0").value_enc)).toBe(depois); expect(secretWrites()).toHaveLength(1);
  });
});
