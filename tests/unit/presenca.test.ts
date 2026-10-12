// Indicador de presença no WhatsApp ("digitando" / "gravando áudio"): regras (presence.ts), o que cada canal REALMENTE oferece
// (Evolution: digitando e gravando, por conversa; API oficial da Meta: só digitando, sobre a mensagem recebida) e o encaixe no núcleo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import type { ChannelAdapter, ChannelAuth, ChannelPresence } from "@/lib/channels/adapter";
import { PRESENCE_MAX_MS, PRESENCE_STEP_MS, pickPresence, presenceEnabled, startPresence } from "@/lib/presence";
import { whatsapp } from "@/lib/channels/whatsapp";
import { whatsappGateway } from "@/lib/channels/whatsapp-gateway";

const AUTH: ChannelAuth = { token: "t", account: "123" };
const adapterWith = (presence?: ChannelPresence): ChannelAdapter => ({ kind: "x", capabilities: { maxText: 100, buttons: false, audio: true }, parse: () => null, send: async () => ({ ok: true, externalId: null }), typing: async () => undefined, presence });
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe("presenceEnabled: ligado por canal, desligado por padrão", () => {
  it("só channels.settings.presence === 'typing' liga", () => {
    expect(presenceEnabled({ presence: "typing" })).toBe(true);
    for (const s of [null, undefined, {}, { ai_reply: true }, { presence: "off" }, { presence: true }, { presence: "recording" }, [], "typing"]) expect(presenceEnabled(s)).toBe(false);
  });
});

describe("pickPresence: só o que o canal sabe mostrar", () => {
  const both = adapterWith({ modes: ["composing", "recording"], start: async () => true });
  const onlyTyping = adapterWith({ modes: ["composing"], start: async () => true });
  it("resposta de texto = digitando; resposta em voz = gravando (quando existe)", () => {
    expect(pickPresence(both, false)).toBe("composing");
    expect(pickPresence(both, true)).toBe("recording");
  });
  it("canal sem 'gravando' (API oficial): voz não vira 'digitando' de mentira — sem indicador", () => {
    expect(pickPresence(onlyTyping, false)).toBe("composing");
    expect(pickPresence(onlyTyping, true)).toBeNull();
  });
  it("canal sem presença: nada", () => {
    expect(pickPresence(adapterWith(), false)).toBeNull();
  });
});

describe("startPresence: ativação, renovação limitada e encerramento", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-12T15:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  const make = (over: Partial<ChannelPresence> = {}) => {
    const calls: { mode: string; messageId: string; durationMs: number }[] = [];
    const stop = vi.fn(async () => undefined);
    const presence: ChannelPresence = { modes: ["composing", "recording"], start: async (_a, _c, mode, o) => { calls.push({ mode, ...o }); return true; }, stop, ...over };
    return { calls, stop, adapter: adapterWith(presence) };
  };
  const run = (adapter: ChannelAdapter, settings: unknown = { presence: "typing" }, replyIsVoice = false) =>
    startPresence({ adapter, auth: AUTH, chatId: "5511", messageId: "wamid.1", settings, replyIsVoice });

  it("desativado (sem a opção no canal): nenhuma chamada, nenhum indicador", async () => {
    const { calls, adapter } = make();
    expect(run(adapter, {})).toBeNull();
    expect(run(adapter, { presence: "off" })).toBeNull();
    await flush();
    expect(calls).toHaveLength(0);
  });

  it("ativado: pede 'digitando' uma vez, sem esperar o canal (a resposta não é atrasada)", async () => {
    const { calls, adapter } = make();
    let release!: () => void;
    adapter.presence!.start = (_a, _c, mode, o) => { calls.push({ mode, ...o }); return new Promise<boolean>((r) => { release = () => r(true); }); };
    const h = run(adapter);
    expect(h).not.toBeNull(); // devolveu na hora, mesmo com o canal ainda "segurando" a chamada
    await flush();
    expect(calls).toEqual([{ mode: "composing", messageId: "wamid.1", durationMs: PRESENCE_STEP_MS }]);
    h!.stop(true); release();
  });

  it("resposta em voz num canal que sabe gravar: pede 'gravando'", async () => {
    const { calls, adapter } = make();
    run(adapter, { presence: "typing" }, true);
    await flush();
    expect(calls[0].mode).toBe("recording");
  });

  it("canal que não renova (Meta): uma chamada só, mesmo com a resposta demorando", async () => {
    const { calls, adapter } = make();
    const h = run(adapter)!;
    await flush(); vi.setSystemTime(Date.now() + 30_000); await flush();
    expect(calls).toHaveLength(1);
    h.stop(true);
  });

  it("canal que renova (Evolution): repete enquanto a resposta é preparada e para ao encerrar", async () => {
    const { calls, adapter } = make({ renewMs: 8000 });
    let n = 0;
    adapter.presence!.start = async (_a, _c, mode, o) => { calls.push({ mode, ...o }); vi.setSystemTime(Date.now() + 8000); n++; return true; };
    const h = run(adapter)!;
    await flush();
    expect(calls.length).toBeGreaterThan(1);
    const before = n;
    h.stop(true);
    await flush();
    expect(n - before).toBeLessThanOrEqual(1); // a chamada em andamento termina, nenhuma nova começa
  });

  it("teto exato: o tempo total pedido ao canal é 45 s, o último passo é encurtado e nada é pedido depois", async () => {
    const { calls, adapter } = make({ renewMs: 8000 });
    const t0 = Date.now();
    adapter.presence!.start = async (_a, _c, mode, o) => { calls.push({ mode, ...o }); vi.setSystemTime(Date.now() + o.durationMs); return true; }; // a chamada dura o que foi pedido
    run(adapter);
    for (let i = 0; i < 30; i++) await flush();
    expect(calls.map((c) => c.durationMs)).toEqual([8000, 8000, 8000, 8000, 8000, 5000]);
    expect(calls.reduce((n, c) => n + c.durationMs, 0)).toBe(PRESENCE_MAX_MS);
    expect(Date.now() - t0).toBe(PRESENCE_MAX_MS);
    vi.setSystemTime(Date.now() + 60_000);
    for (let i = 0; i < 10; i++) await flush();
    expect(calls).toHaveLength(6); // passado o teto, nenhuma renovação
  });

  it("canal recusou: não insiste", async () => {
    const { calls, adapter } = make({ renewMs: 8000 });
    adapter.presence!.start = async (_a, _c, mode, o) => { calls.push({ mode, ...o }); return false; };
    run(adapter);
    await flush();
    expect(calls).toHaveLength(1);
  });

  it("erro do canal nunca sobe nem derruba a resposta", async () => {
    const { adapter } = make();
    adapter.presence!.start = async () => { throw new Error("canal fora do ar"); };
    expect(() => run(adapter)).not.toThrow();
    await flush();
  });

  it("encerrar sem ter respondido apaga o indicador (uma vez); encerrar depois da resposta não chama o canal", async () => {
    const a = make();
    const h1 = run(a.adapter)!; await flush();
    h1.stop(false); h1.stop(false);
    expect(a.stop).toHaveBeenCalledTimes(1);
    const b = make();
    const h2 = run(b.adapter)!; await flush();
    h2.stop(true);
    expect(b.stop).not.toHaveBeenCalled();
  });

  it("falha ao apagar o indicador também não sobe", async () => {
    const { adapter } = make({ stop: async () => { throw new Error("falhou"); } });
    const h = run(adapter)!; await flush();
    expect(() => h.stop(false)).not.toThrow();
    await flush();
  });
});

describe("startPresence: falhas não vazam e são registradas sem dados pessoais", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-12T15:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const adapter = (presence: Partial<ChannelPresence>) => adapterWith({ modes: ["composing"], start: async () => true, ...presence });
  const run = (a: ChannelAdapter) => startPresence({ adapter: a, auth: { token: "TOKEN-SECRETO", account: "123" }, chatId: "5511999990000", messageId: "wamid.SECRETO", settings: { presence: "typing" }, replyIsVoice: false })!;

  it("stop com exceção SÍNCRONA do adaptador não escapa (o finally de handleInbound não pode mascarar nada) e segue idempotente", async () => {
    const stop = vi.fn(() => { throw new Error("falha síncrona"); });
    const h = run(adapter({ stop: stop as unknown as ChannelPresence["stop"] }));
    await flush();
    expect(() => h.stop(false)).not.toThrow();
    expect(() => h.stop(false)).not.toThrow();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("recusa do canal e exceção na ativação viram um aviso técnico mínimo (canal e modo), sem telefone, id, token nem texto do erro", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    run(adapter({ start: async () => false }));
    run(adapter({ start: async () => { throw new Error("POST https://gw.interno/chat/sendPresence/x apikey=TOKEN-SECRETO 5511999990000"); } }));
    await flush();
    expect(warn).toHaveBeenCalledTimes(2);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("canal recusou");
    expect(logged).toContain("falha ao ativar");
    expect(logged).toContain('"canal":"x"');
    for (const secret of ["5511999990000", "wamid.SECRETO", "TOKEN-SECRETO", "gw.interno", "apikey"]) expect(logged).not.toContain(secret);
  });

  it("falha ao apagar o indicador também só gera aviso mínimo", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const h = run(adapter({ stop: async () => { throw new Error("TOKEN-SECRETO"); } }));
    await flush();
    h.stop(false);
    await flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("TOKEN-SECRETO");
  });
});

describe("o que cada canal realmente oferece", () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { calls.push({ url: String(url), body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify({ success: true }), { status: 200 }); }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("API oficial da Meta: só 'digitando', sobre a mensagem recebida (também a marca como lida); 'gravando' não existe e não é simulado", async () => {
    expect(whatsapp.presence!.modes).toEqual(["composing"]);
    expect(whatsapp.presence!.renewMs).toBeUndefined();
    expect(await whatsapp.presence!.start(AUTH, "5511", "composing", { messageId: "wamid.ABC", durationMs: 8000 })).toBe(true);
    expect(calls[0].url).toMatch(/\/123\/messages$/);
    expect(calls[0].body).toEqual({ messaging_product: "whatsapp", status: "read", message_id: "wamid.ABC", typing_indicator: { type: "text" } });
    calls.length = 0;
    expect(await whatsapp.presence!.start(AUTH, "5511", "recording", { messageId: "wamid.ABC", durationMs: 8000 })).toBe(false);
    expect(await whatsapp.presence!.start(AUTH, "5511", "composing", { messageId: "", durationMs: 8000 })).toBe(false);
    expect(await whatsapp.presence!.start({ token: "t", account: null }, "5511", "composing", { messageId: "w", durationMs: 8000 })).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("Meta recusando (token inválido etc.): start devolve false, sem lançar", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: 190, message: "token" } }), { status: 401 })));
    expect(await whatsapp.presence!.start(AUTH, "5511", "composing", { messageId: "wamid.ABC", durationMs: 8000 })).toBe(false);
  });

  it("Evolution (gateway): digitando e gravando, por conversa, com renovação; sem credencial válida não chama a rede", async () => {
    const creds = JSON.stringify({ baseUrl: "http://gw.interno.test:8080", instance: "inst1", token: "token-da-instancia-0001" });
    const auth = { token: creds, account: null };
    const p = whatsappGateway.presence!;
    expect(p.modes).toEqual(["composing", "recording"]);
    expect(p.renewMs).toBeGreaterThan(0);
    expect(await p.start(auth, "5511900000001", "recording", { messageId: "evolution:X", durationMs: 8000 })).toBe(true);
    expect(calls[0]).toEqual({ url: "http://gw.interno.test:8080/chat/sendPresence/inst1", body: { number: "5511900000001", presence: "recording", delay: 8000 } });
    await p.stop!(auth, "5511900000001");
    expect(calls[1].body).toEqual({ number: "5511900000001", presence: "paused", delay: 0 });
    calls.length = 0;
    expect(await p.start({ token: "lixo", account: null }, "55", "composing", { messageId: "x", durationMs: 1000 })).toBe(false);
    expect(calls).toHaveLength(0);
  });
});
