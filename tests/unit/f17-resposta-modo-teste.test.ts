// F17 (revisto em 11/10/2026): a decisão do modo teste (decideOutbound) segue valendo para tudo que NÃO é resposta reativa. A resposta da IA a quem acabou de
// escrever (reactive: true, só core.ts) volta ao remetente, sem modo teste. Os testes abaixo sem `reactive` cobrem o caminho proativo (deliverToChannel usa a mesma função).
// Adaptador e banco simulados: nenhum envio real.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChannelAdapter } from "@/lib/channels/adapter";
import { sendReply, type OutboundTarget } from "@/lib/reply-send";
import type { TestMode } from "@/lib/test-mode";

const TEST = "11111111-1111-4111-8111-111111111111";
const DEST = "5511999990000";
const MODE: TestMode = { email: null, whatsapp: DEST };
const NO_DEST: TestMode = { email: null, whatsapp: null };
const VOICE = { data: new Uint8Array([1, 2, 3]), mime: "audio/ogg", filename: "naya.ogg" };

let inbound = 1;
const db = { from: () => { const q = { eq: () => q, then: (r: (v: unknown) => unknown) => r({ count: inbound }) }; return { select: () => q }; } } as never;
const calls: { to: string; text: string; audio: boolean }[] = [];
const adapter = { kind: "x", capabilities: { maxText: 4000, buttons: false, audio: true },
  send: async (_a: unknown, to: string, m: { text: string; audio?: unknown }) => { calls.push({ to, text: m.text, audio: !!m.audio }); return { ok: true as const, externalId: "e1" }; },
  typing: async () => undefined, parse: () => null } as unknown as ChannelAdapter;
const auth = { token: "t", account: null };
const target = (kind = "instagram", settings: unknown = {}): OutboundTarget => ({ clientId: TEST, conversationId: "c1", channel: { id: "canal", kind, settings }, to: "contato-real", label: "Ana" });
const ensaioEnv = (over: Record<string, string> = {}) => {
  const e = { VERCEL_ENV: "development", F44_ENSAIO: "1", F44_ENSAIO_CLIENT_ID: TEST, F44_ENSAIO_SECRET: "segredo-de-teste-com-mais-de-24-caracteres", ...over };
  for (const [k, v] of Object.entries(e)) vi.stubEnv(k, v);
};
const gw = { f44_ensaio: true, f44_instance: "ensaio2" };
afterEach(() => { calls.length = 0; inbound = 1; vi.unstubAllEnvs(); });

describe("F17: resposta da IA sob o modo teste", () => {
  it("canal comum: vai ao destino de teste com a etiqueta [teste → nome]", async () => {
    const r = await sendReply(db, adapter, auth, MODE, target("whatsapp"), "Oi!", null, true);
    expect(r.ok).toBe(true);
    expect(calls).toEqual([{ to: DEST, text: "[teste → Ana] Oi!", audio: false }]);
  });
  it("sem destino de teste: bloqueia e não chama adapter.send", async () => {
    const r = await sendReply(db, adapter, auth, NO_DEST, target("whatsapp"), "Oi!", null, true);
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
    await sendReply(db, adapter, auth, null, target("whatsapp"), "Oi!", null, true);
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

describe("resposta reativa: volta ao remetente, sem modo teste", () => {
  const reactive = (kind = "whatsapp_gateway"): OutboundTarget => ({ ...target(kind), reactive: true });
  it("modo teste com destino: vai ao remetente, sem etiqueta e nunca ao telefone de teste", async () => {
    const r = await sendReply(db, adapter, auth, MODE, reactive(), "Oi!", null, true);
    expect(r.ok).toBe(true);
    expect(calls).toEqual([{ to: "contato-real", text: "Oi!", audio: false }]);
  });
  it("modo teste SEM destino: também vai ao remetente (não bloqueia)", async () => {
    const r = await sendReply(db, adapter, auth, NO_DEST, reactive("whatsapp"), "Oi!", null, true);
    expect(r.ok).toBe(true); expect(calls).toEqual([{ to: "contato-real", text: "Oi!", audio: false }]);
  });
  it("vale para qualquer canal da conversa (a resposta volta pelo canal de onde veio)", async () => {
    for (const k of ["whatsapp", "whatsapp_gateway", "instagram"]) { calls.length = 0; expect((await sendReply(db, adapter, auth, NO_DEST, reactive(k), "Oi!", null, true)).ok).toBe(true); expect(calls[0].to).toBe("contato-real"); }
  });
  it("modo teste desligado: igual (direto, sem etiqueta)", async () => {
    expect((await sendReply(db, adapter, auth, null, reactive(), "Oi!", null, true)).ok).toBe(true);
    expect(calls).toEqual([{ to: "contato-real", text: "Oi!", audio: false }]);
  });
  it("áudio: o áudio e o texto de plano B vão ao remetente, sem etiqueta", async () => {
    expect((await sendReply(db, adapter, auth, MODE, reactive(), "x".repeat(1100), VOICE, false)).ok).toBe(true);
    expect(calls.map((c) => c.to)).toEqual(["contato-real", "contato-real"]); expect(calls.every((c) => !c.text.startsWith("[teste"))).toBe(true);
  });
  it("sem `reactive` (proativo), o modo teste continua mandando para o destino de teste ou bloqueando", async () => {
    expect((await sendReply(db, adapter, auth, MODE, target("whatsapp_gateway"), "Oi!", null, true)).ok).toBe(true);
    expect(calls).toEqual([{ to: DEST, text: "[teste → Ana] Oi!", audio: false }]); calls.length = 0;
    const blocked = await sendReply(db, adapter, auth, NO_DEST, target("whatsapp_gateway"), "Oi!", null, true);
    expect(blocked).toMatchObject({ ok: false, blocked: true }); expect(calls).toHaveLength(0);
  });
});

// O núcleo precisa usar o módulo e SÓ ele marca `reactive`: nenhum caminho proativo pode ganhar a exceção por engano.
describe("ligação no núcleo e isolamento dos caminhos proativos", () => {
  const read = async (f: string) => (await import("node:fs")).readFileSync(new URL(`../../src/${f}`, import.meta.url), "utf8");
  it("reply() de core.ts não chama adapter.send direto e marca a resposta como reativa", async () => {
    const src = await read("lib/core.ts");
    expect(src).toMatch(/sendReply\(/); expect(src).toMatch(/reactive: true/);
    expect(src.match(/adapter\.send\(auth, msg\.chatId/g)).toBeNull();
  });
  it("`reactive` só aparece em core.ts (resposta da IA) e nos 2 pontos de resposta humana do painel; máquinas, campanhas, lembretes, NPS, mensagem da IA e questionários seguem o modo teste", async () => {
    for (const f of ["lib/automations.ts", "lib/email-marketing.ts", "lib/mensagem-ia.ts", "lib/nps-reply-data.ts", "app/c/[slug]/questionarios/actions.ts"]) {
      expect(await read(f), f).not.toMatch(/reactive/);
    }
    expect((await read("lib/core.ts")).match(/reactive: true/g)).toHaveLength(1); // a resposta da IA
    expect((await read("app/c/[slug]/actions.ts")).match(/\{ reactive: true, humanAgent: true \}/g)).toHaveLength(2); // texto/imagem e áudio do atendente
  });
  it("`humanAgent` (tag do Instagram para atendente humano) só é ligado pelas 2 ações do painel; nenhum outro código de envio o recebe", async () => {
    expect((await read("app/c/[slug]/actions.ts")).match(/humanAgent: true/g)).toHaveLength(2);
    for (const f of ["lib/automations.ts", "lib/email-marketing.ts", "lib/mensagem-ia.ts", "lib/nps-reply-data.ts", "lib/reply-send.ts", "app/c/[slug]/questionarios/actions.ts", "app/c/[slug]/nps/respostas/actions.ts"]) {
      expect(await read(f), f).not.toMatch(/humanAgent/);
    }
    const core = await read("lib/core.ts");
    expect(core.match(/options\?\.humanAgent/g)).toHaveLength(1);
  });
  it("deliverToChannel (todo envio proativo) continua decidindo pelo modo teste", async () => {
    const core = await read("lib/core.ts");
    expect(core).toMatch(/decideOutbound\(db, testMode, \{ clientId, conversationId, channel: \{ \.\.\.channel \}, to: ident\.external_id, label, reactive, transactionalDirect \}\)/);
    expect(core).toMatch(/const reactive = options\?\.reactive === true;/);
    expect(core).not.toMatch(/contactWroteRecently|REACTIVE_WINDOW/); // o atendente humano responde a qualquer momento: nenhuma janela própria
  });
  it("F12: `transactional` só existe em automations.ts (Confirmação/Lembrete) e na decisão de core.ts; nenhum outro envio proativo pode pedir a exceção", async () => {
    for (const f of ["lib/email-marketing.ts", "lib/mensagem-ia.ts", "lib/nps-reply-data.ts", "app/c/[slug]/questionarios/actions.ts", "app/c/[slug]/actions.ts", "lib/reply-send.ts"]) {
      expect(await read(f), f).not.toMatch(/transactional:/);
    }
    const auto = await read("lib/automations.ts");
    expect(auto).toMatch(/opts\.transactional \? \{ transactional: true \} : undefined/);
    expect(auto).toMatch(/automation\.kind === "confirmacao" \|\| automation\.kind === "lembrete"/);
    expect(auto).not.toMatch(/FOLLOW_UP_KIND[^\n]*transactional/);
  });
  it("F12: a decisão `transactionalDirect` é montada só em deliverToChannel (nunca vem de quem chama) e exige modo teste, lista de empresas, canal gateway e entrada do webhook", async () => {
    const core = await read("lib/core.ts");
    expect(core).toMatch(/const transactionalDirect = !reactive && options\?\.transactional === true && testMode !== null && channel\.kind === "whatsapp_gateway"/);
    expect(core).toMatch(/isDirectTransactionalClient\(clientId\) && await hasWebhookInbound\(/);
    expect((await read("lib/reply-send.ts")).match(/transactionalDirect/g)!.length).toBeGreaterThan(0);
  });
  it("F12: o adaptador do gateway declara o prefixo de id do webhook (e o parser grava com ele); sem prefixo declarado não há exceção", async () => {
    const { whatsappGateway } = await import("@/lib/channels/whatsapp-gateway");
    const { evolutionDriver } = await import("@/lib/gateway/evolution");
    expect(whatsappGateway.inboundIdPrefix).toBe(evolutionDriver.idPrefix);
    expect(await read("lib/gateway/evolution-parser.ts")).toMatch(/externalId: `evolution:\$\{id\}`/);
    expect(evolutionDriver.idPrefix).toBe("evolution:");
  });
});

