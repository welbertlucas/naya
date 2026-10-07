// F17: a resposta da IA a quem acabou de escrever obedece ao modo teste, com as mesmas regras de deliverToChannel.
// Adaptador e banco simulados: nenhum envio real.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelAdapter } from "@/lib/channels/adapter";
import { sendReply, type OutboundTarget } from "@/lib/reply-send";
import type { TestMode } from "@/lib/test-mode";

const TEST = "11111111-1111-4111-8111-111111111111";
const DEST = "5511999990000";
const MODE: TestMode = { email: null, telegram: "tg-teste", whatsapp: DEST };
const NO_DEST: TestMode = { email: null, telegram: null, whatsapp: null };
const VOICE = { data: new Uint8Array([1, 2, 3]), mime: "audio/ogg", filename: "naya.ogg" };

let inbound = 1;
const db = { from: () => { const q = { eq: () => q, then: (r: (v: unknown) => unknown) => r({ count: inbound }) }; return { select: () => q }; } } as never;
const calls: { to: string; text: string; audio: boolean }[] = [];
const adapter = { kind: "x", capabilities: { maxText: 4000, buttons: false, audio: true },
  send: async (_a: unknown, to: string, m: { text: string; audio?: unknown }) => { calls.push({ to, text: m.text, audio: !!m.audio }); return { ok: true as const, externalId: "e1" }; },
  typing: async () => undefined, parse: () => null } as unknown as ChannelAdapter;
const auth = { token: "t", account: null };
const target = (kind = "telegram", settings: unknown = {}): OutboundTarget => ({ clientId: TEST, conversationId: "c1", channel: { id: "canal", kind, settings }, to: "contato-real", label: "Ana" });
const ensaioEnv = (over: Record<string, string> = {}) => {
  const e = { VERCEL_ENV: "development", F44_ENSAIO: "1", F44_ENSAIO_CLIENT_ID: TEST, F44_ENSAIO_SECRET: "segredo-de-teste-com-mais-de-24-caracteres", ...over };
  for (const [k, v] of Object.entries(e)) vi.stubEnv(k, v);
};
const gw = { f44_ensaio: true, f44_instance: "ensaio2" };
afterEach(() => { calls.length = 0; inbound = 1; vi.unstubAllEnvs(); });

describe("F17: resposta da IA sob o modo teste", () => {
  it("canal comum: vai ao destino de teste com a etiqueta [teste → nome]", async () => {
    const r = await sendReply(db, adapter, auth, MODE, target("telegram"), "Oi!", null, true);
    expect(r.ok).toBe(true);
    expect(calls).toEqual([{ to: "tg-teste", text: "[teste → Ana] Oi!", audio: false }]);
  });
  it("sem destino de teste: bloqueia e não chama adapter.send", async () => {
    const r = await sendReply(db, adapter, auth, NO_DEST, target("telegram"), "Oi!", null, true);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Modo teste: sem destino/);
    expect(calls).toHaveLength(0);
  });
  it("ensaio2 (fora de produção, contato já escreveu): envio direto, sem etiqueta", async () => {
    ensaioEnv();
    await sendReply(db, adapter, auth, MODE, target("whatsapp_gateway", gw), "Oi!", null, true);
    expect(calls).toEqual([{ to: "contato-real", text: "Oi!", audio: false }]);
  });
  it("ensaio2 + VERCEL_ENV=production: sem exceção, vai ao destino de teste", async () => {
    ensaioEnv({ VERCEL_ENV: "production" });
    await sendReply(db, adapter, auth, MODE, target("whatsapp_gateway", gw), "Oi!", null, true);
    expect(calls).toEqual([{ to: DEST, text: "[teste → Ana] Oi!", audio: false }]);
  });
  it("canal de ensaio sem mensagem de entrada: não é direto", async () => {
    ensaioEnv(); inbound = 0;
    await sendReply(db, adapter, auth, MODE, target("whatsapp_gateway", gw), "Oi!", null, true);
    expect(calls[0].to).toBe(DEST);
  });
  it("outro canal gateway (sem f44_ensaio) não usa a exceção", async () => {
    ensaioEnv();
    await sendReply(db, adapter, auth, MODE, target("whatsapp_gateway", {}), "Oi!", null, true);
    expect(calls[0].to).toBe(DEST);
  });
  it("modo teste desligado: comportamento atual (direto, sem etiqueta)", async () => {
    await sendReply(db, adapter, auth, null, target("telegram"), "Oi!", null, true);
    expect(calls).toEqual([{ to: "contato-real", text: "Oi!", audio: false }]);
  });
  it("áudio que cabe na legenda: um envio, ao destino de teste, com etiqueta", async () => {
    await sendReply(db, adapter, auth, MODE, target("whatsapp"), "Oi!", VOICE, true);
    expect(calls).toEqual([{ to: DEST, text: "[teste → Ana] Oi!", audio: true }]);
  });
  it("áudio com texto longo: o texto à parte (plano B) também é desviado e etiquetado", async () => {
    await sendReply(db, adapter, auth, MODE, target("whatsapp"), "texto longo", VOICE, false);
    expect(calls.map((c) => c.to)).toEqual([DEST, DEST]);
    expect(calls[0].audio).toBe(true);
    expect(calls[1]).toEqual({ to: DEST, text: "[teste → Ana] texto longo", audio: false });
  });
  it("áudio sem destino de teste: bloqueia, nada sai", async () => {
    const r = await sendReply(db, adapter, auth, NO_DEST, target("whatsapp"), "Oi!", VOICE, false);
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
  it("áudio no ensaio2: direto, sem etiqueta", async () => {
    ensaioEnv();
    await sendReply(db, adapter, auth, MODE, target("whatsapp_gateway", gw), "Oi!", VOICE, true);
    expect(calls).toEqual([{ to: "contato-real", text: "Oi!", audio: true }]);
  });
});

// O núcleo precisa usar o módulo: sem isso o teste acima não protege a resposta real.
describe("F17: ligação no núcleo", () => {
  it("reply() de core.ts não chama adapter.send direto", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../../src/lib/core.ts", import.meta.url), "utf8");
    expect(src).toMatch(/sendReply\(/);
    expect(src.match(/adapter\.send\(auth, msg\.chatId/g)).toBeNull();
  });
});
