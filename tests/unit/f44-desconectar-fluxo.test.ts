// F44: fluxo "Desconectar WhatsApp" no navegador e o número do WhatsApp conectado. Relógio, fetch e action simulados; nenhuma rede.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDisconnectFlow, DISCONNECT_POLL_MAX, DISCONNECT_POLL_MS, MSG_SLOW, type DisconnectView } from "@/lib/gateway/disconnect-flow";
import type { DisconnectResult } from "@/lib/gateway/disconnect";
import { formatGatewayPhone } from "@/lib/gateway/phone";

const CH = "11111111-1111-4111-8111-111111111111";
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const okNow: DisconnectResult = { ok: true, channelId: CH, status: "desconectado", confirmed: true };
const okLater: DisconnectResult = { ok: true, channelId: CH, status: "conectado", confirmed: false };

function setup(o: { result?: DisconnectResult | (() => Promise<DisconnectResult>); status?: ("conectado" | "desconectado" | "rede" | 500)[] } = {}) {
  let now = 0, nextId = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const calls: string[] = [], views: DisconnectView[] = [];
  const statuses = [...(o.status ?? ["desconectado"])];
  const onDone = vi.fn();
  const given = o.result;
  const disconnect = vi.fn<() => Promise<DisconnectResult>>(typeof given === "function" ? given : async () => given ?? okNow);
  const flow = createDisconnectFlow(CH, {
    disconnect,
    fetch: (async (url: string) => {
      calls.push(url);
      const s = statuses.length > 1 ? statuses.shift()! : statuses[0];
      if (s === "rede") throw new Error("rede");
      if (s === 500) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({ status: s }), { status: 200 });
    }) as unknown as typeof fetch,
    setTimeout: (fn, ms) => { const id = ++nextId; timers.set(id, { at: now + ms, fn }); return id; }, clearTimeout: (t) => { timers.delete(t as number); },
    onChange: (v) => views.push(v), onDone,
  });
  return {
    flow, calls, views, disconnect, onDone, timers,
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
  };
}
const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
const storage = { setItem: vi.fn(), getItem: vi.fn() };
beforeEach(() => { consoleSpies.forEach((s) => s.mockReset().mockImplementation(() => undefined)); Object.values(storage).forEach((f) => f.mockReset()); vi.stubGlobal("localStorage", storage); vi.stubGlobal("sessionStorage", storage); });
afterEach(() => vi.unstubAllGlobals());

describe("fluxo de desconectar", () => {
  it("pergunta antes: pedir abre a confirmação, cancelar volta, e nada é chamado até confirmar", async () => {
    const h = setup();
    h.flow.ask(); expect(h.last()).toEqual({ kind: "confirmar" });
    h.flow.cancel(); expect(h.last()).toEqual({ kind: "ocioso" });
    await h.flow.confirm(); // sem pedir antes: não faz nada
    expect(h.disconnect).not.toHaveBeenCalled(); expect(h.calls).toHaveLength(0);
  });
  it("confirmado pelo gateway na hora: desconectando -> pronto, atualiza o card uma vez e não consulta o status", async () => {
    const h = setup({ result: okNow });
    h.flow.ask(); await h.flow.confirm(); await flush();
    expect(h.views.map((v) => v.kind)).toEqual(["confirmar", "desconectando", "pronto"]);
    expect(h.disconnect).toHaveBeenCalledTimes(1); expect(h.onDone).toHaveBeenCalledTimes(1); expect(h.calls).toHaveLength(0);
  });
  it("ainda não confirmado: acompanha SÓ o /status a cada 2 s até sair de conectado, e nunca chama o /qr", async () => {
    const h = setup({ result: okLater, status: ["conectado", "conectado", "desconectado"] });
    h.flow.ask(); await h.flow.confirm(); await flush();
    expect(h.last()).toEqual({ kind: "desconectando" }); expect(h.calls).toHaveLength(0);
    await h.advance(DISCONNECT_POLL_MS); expect(h.calls).toHaveLength(1);
    await h.advance(DISCONNECT_POLL_MS * 2);
    expect(h.last()).toEqual({ kind: "pronto" }); expect(h.onDone).toHaveBeenCalledTimes(1);
    expect(h.calls.every((c) => c === `/api/gateway/${CH}/status`)).toBe(true); expect(h.calls.some((c) => c.includes("/qr"))).toBe(false);
    await h.advance(60_000); expect(h.calls).toHaveLength(3); expect(h.timers.size).toBe(0); // parou
  });
  it("status com erro ou rede não conta como desconectado: segue tentando", async () => {
    const h = setup({ result: okLater, status: ["rede", 500, "desconectado"] });
    h.flow.ask(); await h.flow.confirm(); await flush();
    await h.advance(DISCONNECT_POLL_MS * 2); expect(h.last()).toEqual({ kind: "desconectando" });
    await h.advance(DISCONNECT_POLL_MS); expect(h.last()).toEqual({ kind: "pronto" });
  });
  it("o gateway nunca confirma: depois de ~16 s avisa que está demorando, atualiza a página e para", async () => {
    const h = setup({ result: okLater, status: ["conectado"] });
    h.flow.ask(); await h.flow.confirm(); await flush();
    await h.advance(DISCONNECT_POLL_MS * (DISCONNECT_POLL_MAX + 2));
    expect(h.last()).toEqual({ kind: "erro", message: MSG_SLOW }); expect(h.calls).toHaveLength(DISCONNECT_POLL_MAX); expect(h.onDone).toHaveBeenCalledTimes(1); expect(h.timers.size).toBe(0);
  });
  it("erro da action (qualquer código): mostra a mensagem fixa, não consulta nada e deixa tentar de novo", async () => {
    const h = setup({ result: { ok: false, code: "gateway_indisponivel", message: "Não foi possível falar com o serviço de conexão do WhatsApp agora. Tente de novo em instantes." } });
    h.flow.ask(); await h.flow.confirm(); await flush();
    expect(h.last()).toEqual({ kind: "erro", message: "Não foi possível falar com o serviço de conexão do WhatsApp agora. Tente de novo em instantes." });
    expect(h.calls).toHaveLength(0); expect(h.onDone).not.toHaveBeenCalled();
    h.flow.ask(); expect(h.last()).toEqual({ kind: "confirmar" });
  });
  it("action lançando exceção: erro genérico sem o texto da exceção", async () => {
    const h = setup({ result: async () => { throw new Error("segredo-interno http://gateway-privado"); } });
    h.flow.ask(); await h.flow.confirm(); await flush();
    expect(h.last()).toMatchObject({ kind: "erro" }); expect(JSON.stringify(h.last())).not.toContain("segredo-interno");
  });
  it("duplo clique em Desconectar: a action roda uma vez só", async () => {
    const h = setup({ result: okNow });
    h.flow.ask(); await Promise.all([h.flow.confirm(), h.flow.confirm(), h.flow.confirm()]); await flush();
    expect(h.disconnect).toHaveBeenCalledTimes(1);
  });
  it("fechar a tela: cancela o timer e ignora respostas atrasadas", async () => {
    const h = setup({ result: okLater, status: ["conectado"] });
    h.flow.ask(); await h.flow.confirm(); await flush();
    h.flow.close(); expect(h.timers.size).toBe(0);
    const n = h.views.length;
    await h.advance(120_000);
    expect(h.calls).toHaveLength(0); expect(h.views.length).toBe(n); expect(h.onDone).not.toHaveBeenCalled();
  });
  it("sem storage, sem console e sem segredos no cliente", async () => {
    const h = setup({ result: okLater, status: ["rede", "desconectado"] });
    h.flow.ask(); await h.flow.confirm(); await h.advance(60_000); h.flow.close();
    expect(Object.values(storage).every((f) => f.mock.calls.length === 0)).toBe(true);
    for (const s of consoleSpies) expect(s).not.toHaveBeenCalled();
    const src = readFileSync(join(process.cwd(), "src/lib/gateway/disconnect-flow.ts"), "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    expect(src).not.toMatch(/localStorage|sessionStorage|console\.|process\.env|instance_name|bot_token|webhook_secret|client_id/);
  });
});

describe("número do WhatsApp conectado", () => {
  it("formata celular e fixo do Brasil e deixa outros países só com +DDI", () => {
    expect(formatGatewayPhone("5511912345678")).toBe("+55 11 91234-5678");
    expect(formatGatewayPhone("551133334444")).toBe("+55 11 3333-4444");
    expect(formatGatewayPhone("14155550123")).toBe("+14155550123");
  });
  it("sem número, vazio ou fora do padrão: null (nunca inventa)", () => {
    for (const v of [null, undefined, "", "abc", "123", "5511 91234 5678", "5511912345678@s.whatsapp.net", "1".repeat(16)]) expect(formatGatewayPhone(v as string), String(v)).toBeNull();
  });
});
