// F44: fluxo "Conectar WhatsApp" no navegador (provisionar -> QR uma vez -> acompanhar só o status). Relógio, fetch, visibilidade e action simulados:
// nenhuma rede, nenhuma Evolution, nenhuma instância, e a action real nunca roda.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createConnectFlow, MSG_QR_FIRST, MSG_QR_RENEW, STATUS_INTERVAL_MS, type FlowView } from "@/lib/gateway/connect-flow";
import type { ConnectResult } from "@/lib/gateway/connect";

const CH = "11111111-1111-4111-8111-111111111111";
const QR1 = "data:image/png;base64,QR-UM-AAAAAAAAAAAAAAAAAAAA", QR2 = "data:image/png;base64,QR-DOIS-BBBBBBBBBBBBBBBBBBB";
const OK: ConnectResult = { ok: true, channelId: CH, instanceName: `naya-${CH}`, status: "desconectado", instanceCreated: true, webhookConfigured: true };
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

type Reply = { status: number; body: unknown } | "rede";
function setup(o: { connect?: () => Promise<ConnectResult>; qr?: Reply[]; status?: Reply[] } = {}) {
  let now = 0, nextId = 0, visible = true;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const listeners = new Set<() => void>();
  const calls: string[] = [], views: FlowView[] = [];
  const scripts = { qr: [...(o.qr ?? [{ status: 200, body: { status: "aguardando_qr", qr: QR1, count: 1 } }])], status: [...(o.status ?? [])] };
  const onConnected = vi.fn();
  const connect = vi.fn(o.connect ?? (async () => OK));
  const fetchFake = (async (url: string) => {
    const kind = url.endsWith("/qr") ? "qr" : "status";
    calls.push(`${kind}:${url}`);
    const r = (scripts[kind].length > 1 ? scripts[kind].shift() : scripts[kind][0]) ?? { status: 200, body: { status: "aguardando_qr" } };
    if (r === "rede") throw new Error("rede");
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  const flow = createConnectFlow({
    connect, fetch: fetchFake,
    setTimeout: (fn, ms) => { const id = ++nextId; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (t) => { timers.delete(t as number); },
    isVisible: () => visible,
    onVisibilityChange: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    onChange: (v) => views.push(v), onConnected,
  });
  return {
    flow, calls, views, connect, onConnected, timers, listeners, scripts,
    count: (k: "qr" | "status") => calls.filter((c) => c.startsWith(`${k}:`)).length,
    last: () => views[views.length - 1],
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; timers.delete(next[0]); next[1].fn(); await flush();
      }
      now = end;
    },
    async setVisible(v: boolean) { visible = v; listeners.forEach((l) => l()); await flush(); },
  };
}
const open = async (o?: Parameters<typeof setup>[0]) => { const h = setup(o); await h.flow.start(); await flush(); return h; };

const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
const storage = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() };
beforeEach(() => { consoleSpies.forEach((s) => s.mockReset().mockImplementation(() => undefined)); Object.values(storage).forEach((f) => f.mockReset()); vi.stubGlobal("localStorage", storage); vi.stubGlobal("sessionStorage", storage); });
afterEach(() => vi.unstubAllGlobals());

describe("abrir: provisionar e pedir o QR", () => {
  it("provisionando -> preparando -> QR, com UMA chamada à action e UMA ao /qr", async () => {
    const h = await open();
    expect(h.views.map((v) => v.kind)).toEqual(["provisionando", "preparando", "qr"]);
    expect(h.last()).toMatchObject({ kind: "qr", qr: QR1, count: 1, stale: false, notice: null });
    expect(h.connect).toHaveBeenCalledTimes(1); expect(h.count("qr")).toBe(1);
    expect(h.calls[0]).toBe(`qr:/api/gateway/${CH}/qr`); // o channelId vem da action; nada do cliente decide a empresa
  });
  it("QR sem count: aceito, count nulo", async () => {
    const h = await open({ qr: [{ status: 200, body: { status: "aguardando_qr", qr: QR1 } }] });
    expect(h.last()).toMatchObject({ kind: "qr", qr: QR1, count: null });
  });
  it("já conectado no /qr: vira conectado, atualiza o card e nunca acompanha status", async () => {
    const h = await open({ qr: [{ status: 200, body: { status: "conectado" } }] });
    expect(h.last()).toEqual({ kind: "conectado" }); expect(h.onConnected).toHaveBeenCalledTimes(1);
    await h.advance(60_000);
    expect(h.count("status")).toBe(0);
  });
  it.each([
    ["nao_autenticado", "Entre na sua conta para conectar o WhatsApp."], ["sem_permissao", "Você não tem permissão para conectar o WhatsApp desta empresa."],
    ["configuracao_ausente", "A conexão não está disponível neste ambiente."], ["gateway_indisponivel", "Não foi possível falar com o serviço agora."], ["falha", "Não foi possível preparar a conexão."],
  ] as const)("erro %s da action: mostra a mensagem fixa e não chama a rede", async (code, message) => {
    const h = await open({ connect: async () => ({ ok: false, code, message }) });
    expect(h.last()).toEqual({ kind: "erro", message }); expect(h.calls).toHaveLength(0); expect(h.timers.size).toBe(0);
  });
  it("a action lançando exceção vira erro genérico, sem o texto da exceção; tentar de novo recomeça", async () => {
    let n = 0;
    const h = await open({ connect: async () => { if (n++ === 0) throw new Error("segredo-interno http://gateway-privado"); return OK; } });
    expect(h.last()).toMatchObject({ kind: "erro" }); expect(JSON.stringify(h.last())).not.toContain("segredo-interno");
    await h.flow.retry(); await flush();
    expect(h.last()).toMatchObject({ kind: "qr", qr: QR1 }); expect(h.connect).toHaveBeenCalledTimes(2);
  });
  it("primeiro /qr com erro do gateway (502/429/rede): mensagem fixa e tentar de novo pede o /qr de novo (sem loop)", async () => {
    for (const reply of [{ status: 502, body: { error: "Gateway do WhatsApp: HTTP 500 http://interno" } }, { status: 429, body: { error: "x" } }, "rede"] as Reply[]) {
      const h = await open({ qr: [reply, { status: 200, body: { status: "aguardando_qr", qr: QR1, count: 1 } }] });
      expect(h.last()).toEqual({ kind: "erro", message: MSG_QR_FIRST });
      await h.advance(60_000); expect(h.count("qr")).toBe(1); // não tenta sozinho
      await h.flow.retry(); await flush();
      expect(h.count("qr")).toBe(2); expect(h.last()).toMatchObject({ kind: "qr" });
    }
  });
  it("401, 403 e 404 do /qr usam a mensagem fixa do servidor", async () => {
    const h = await open({ qr: [{ status: 403, body: { error: "Sem permissão" } }] });
    expect(h.last()).toEqual({ kind: "erro", message: "Sem permissão" });
  });
});

describe("QR novo: só quando o usuário pede", () => {
  it("count alterado: substitui o QR; o mesmo count e QR: nada muda", async () => {
    const h = await open({ qr: [{ status: 200, body: { status: "aguardando_qr", qr: QR1, count: 1 } }, { status: 200, body: { status: "aguardando_qr", qr: QR2, count: 2 } }, { status: 200, body: { status: "aguardando_qr", qr: QR2, count: 2 } }] });
    await h.flow.renew(); await flush();
    expect(h.last()).toMatchObject({ qr: QR2, count: 2, busy: false });
    const before = h.last();
    await h.flow.renew(); await flush();
    expect(h.last()).toMatchObject({ qr: (before as { qr: string }).qr, count: 2 });
    expect(h.count("qr")).toBe(3);
  });
  it("limite ou erro ao renovar: mantém o QR que estava na tela, mostra a mensagem amigável e não tenta de novo sozinho", async () => {
    const h = await open({ qr: [{ status: 200, body: { status: "aguardando_qr", qr: QR1, count: 1 } }, { status: 429, body: { error: "Aguarde" } }] });
    await h.flow.renew(); await flush();
    expect(h.last()).toMatchObject({ kind: "qr", qr: QR1, notice: MSG_QR_RENEW, busy: false });
    expect(MSG_QR_RENEW).toBe("Não foi possível gerar um novo código agora. Aguarde alguns minutos e tente novamente.");
    await h.advance(120_000);
    expect(h.count("qr")).toBe(2);
  });
  it("dois pedidos ao mesmo tempo viram um só", async () => {
    const h = await open();
    await Promise.all([h.flow.renew(), h.flow.renew(), h.flow.renew()]);
    expect(h.count("qr")).toBe(2);
  });
  it("renovar e já estar conectado: conectado", async () => {
    const h = await open({ qr: [{ status: 200, body: { status: "aguardando_qr", qr: QR1, count: 1 } }, { status: 200, body: { status: "conectado" } }] });
    await h.flow.renew(); await flush();
    expect(h.last()).toEqual({ kind: "conectado" }); expect(h.onConnected).toHaveBeenCalledTimes(1);
  });
});

describe("acompanhar o status", () => {
  it("chama /status a cada 5 s e NUNCA chama /qr em loop", async () => {
    const h = await open({ status: [{ status: 200, body: { status: "aguardando_qr" } }] });
    expect(h.count("status")).toBe(0);
    await h.advance(STATUS_INTERVAL_MS - 1); expect(h.count("status")).toBe(0);
    await h.advance(1); expect(h.count("status")).toBe(1);
    await h.advance(STATUS_INTERVAL_MS * 4); expect(h.count("status")).toBe(5);
    expect(h.count("qr")).toBe(1);
    expect(h.calls.filter((c) => c.startsWith("status:")).every((c) => c === `status:/api/gateway/${CH}/status`)).toBe(true);
  });
  it("ao conectar: mostra sucesso, atualiza o card uma vez e para tudo", async () => {
    const h = await open({ status: [{ status: 200, body: { status: "aguardando_qr" } }, { status: 200, body: { status: "conectado" } }] });
    await h.advance(STATUS_INTERVAL_MS * 2);
    expect(h.last()).toEqual({ kind: "conectado" }); expect(h.onConnected).toHaveBeenCalledTimes(1);
    const n = h.count("status");
    await h.advance(120_000);
    expect(h.count("status")).toBe(n); expect(h.timers.size).toBe(0); expect(h.count("qr")).toBe(1);
  });
  it("desconectado: continua acompanhando, sem pedir QR; depois de 3 seguidas avisa que o código pode ter vencido (ainda sem /qr)", async () => {
    const h = await open({ status: [{ status: 200, body: { status: "desconectado" } }] });
    await h.advance(STATUS_INTERVAL_MS * 2); expect(h.last()).toMatchObject({ stale: false });
    await h.advance(STATUS_INTERVAL_MS); expect(h.last()).toMatchObject({ stale: true });
    await h.advance(STATUS_INTERVAL_MS * 4);
    expect(h.count("qr")).toBe(1); expect(h.count("status")).toBe(7);
    await h.flow.renew(); await flush(); // só o usuário gera o novo
    expect(h.last()).toMatchObject({ stale: false }); expect(h.count("qr")).toBe(2);
  });
  it("erro no status: espera cada vez mais (10, 20, 30 s) e volta a 5 s quando se recupera, sem derrubar o QR", async () => {
    const h = await open({ status: ["rede", "rede", "rede", "rede", { status: 200, body: { status: "aguardando_qr" } }] });
    await h.advance(5000); expect(h.count("status")).toBe(1);
    await h.advance(9_999); expect(h.count("status")).toBe(1);
    await h.advance(1); expect(h.count("status")).toBe(2);        // +10 s
    await h.advance(20_000); expect(h.count("status")).toBe(3);   // +20 s
    await h.advance(30_000); expect(h.count("status")).toBe(4);   // +30 s (teto)
    await h.advance(30_000); expect(h.count("status")).toBe(5);   // recuperou
    await h.advance(5_000); expect(h.count("status")).toBe(6);    // de volta a 5 s
    expect(h.last()).toMatchObject({ kind: "qr", qr: QR1 }); expect(h.count("qr")).toBe(1);
  });
  it("resposta de erro HTTP no status também conta como falha, sem mudar a tela", async () => {
    const h = await open({ status: [{ status: 502, body: { error: "x" } }] });
    await h.advance(5000);
    expect(h.last()).toMatchObject({ kind: "qr", qr: QR1, notice: null });
  });
});

describe("aba oculta, fechar e timers", () => {
  it("aba oculta pausa; ao voltar confere na hora e retoma, com um timer só", async () => {
    const h = await open({ status: [{ status: 200, body: { status: "aguardando_qr" } }] });
    await h.advance(5000); expect(h.count("status")).toBe(1);
    await h.setVisible(false); expect(h.timers.size).toBe(0);
    await h.advance(60_000); expect(h.count("status")).toBe(1);
    await h.setVisible(true); expect(h.count("status")).toBe(2);   // confere já
    await h.advance(5000); expect(h.count("status")).toBe(3);      // retomou
    expect(h.timers.size).toBe(1);
  });
  it("alternar a visibilidade várias vezes não duplica timers nem chamadas", async () => {
    const h = await open({ status: [{ status: 200, body: { status: "aguardando_qr" } }] });
    for (let i = 0; i < 5; i++) { await h.setVisible(false); await h.setVisible(true); }
    expect(h.timers.size).toBe(1);
    const before = h.count("status");
    await h.advance(5000);
    expect(h.count("status")).toBe(before + 1);
  });
  it("fechar: cancela o timer, remove o listener, ignora respostas atrasadas e não chama mais nada", async () => {
    const h = await open({ status: [{ status: 200, body: { status: "aguardando_qr" } }] });
    expect(h.listeners.size).toBe(1);
    h.flow.close();
    expect(h.timers.size).toBe(0); expect(h.listeners.size).toBe(0);
    const calls = h.calls.length, views = h.views.length;
    await h.advance(120_000); await h.setVisible(true); await h.flow.renew(); await flush();
    expect(h.calls.length).toBe(calls); expect(h.views.length).toBe(views);
  });
  it("fechar durante a provisão: nada acontece depois", async () => {
    let release!: (r: ConnectResult) => void;
    const h = setup({ connect: () => new Promise<ConnectResult>((res) => { release = res; }) });
    const started = h.flow.start();
    h.flow.close(); release(OK); await started; await flush();
    expect(h.calls).toHaveLength(0); expect(h.listeners.size).toBe(0);
  });
  it("aba oculta antes do QR: não agenda; só agenda quando voltar", async () => {
    const h = setup({ status: [{ status: 200, body: { status: "aguardando_qr" } }] });
    await h.setVisible(false);
    await h.flow.start(); await flush();
    expect(h.last()).toMatchObject({ kind: "qr" }); expect(h.timers.size).toBe(0);
    await h.setVisible(true); expect(h.count("status")).toBe(1);
  });
});

describe("segurança do cliente", () => {
  it("o QR não vai para localStorage, sessionStorage nem console, em nenhum caminho", async () => {
    const h = await open({ qr: [{ status: 200, body: { status: "aguardando_qr", qr: QR1, count: 1 } }, { status: 502, body: { error: "falha" } }], status: ["rede", { status: 200, body: { status: "conectado" } }] });
    await h.flow.renew(); await h.advance(60_000); h.flow.close();
    expect(Object.values(storage).every((f) => f.mock.calls.length === 0)).toBe(true);
    for (const s of consoleSpies) expect(s).not.toHaveBeenCalled();
  });
  it("o módulo do fluxo não usa storage, console, analytics nem segredos do gateway", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/gateway/connect-flow.ts"), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    expect(src).not.toMatch(/localStorage|sessionStorage|indexedDB|console\.|gtag|analytics|GATEWAY_ADMIN_KEY|bot_token|webhook_secret|process\.env/);
  });
});
