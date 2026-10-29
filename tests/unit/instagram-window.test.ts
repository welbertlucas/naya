// Janela de resposta do Instagram: 24 h para todos, até 7 dias só para o atendente humano (tag human_agent). Regra pura + envio de ponta a ponta
// (deliverToChannel real, adaptador real, banco em memória, fetch simulado). Nada de rede nem de mensagem real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const NOW = Date.parse("2026-10-11T15:00:00.000Z");
const H = 3600 * 1000, D = 24 * H;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const db = vi.hoisted(() => ({
  lastInbound: null as string | null,
  inboundFilters: {} as Record<string, unknown>,
  inserts: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
  hiddenConversation: false,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain = (data: unknown) => { const q: Record<string, unknown> = { eq: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data, error: null }) }; return q; };
      if (table === "conversations") return { select: () => chain(db.hiddenConversation ? null : { contact_id: "ct-1", channels: { id: "ch-1", kind: "instagram", status: "conectado", external_id: "17841400000000111", settings: {} } }) };
      if (table === "contact_identities") return { select: () => chain({ external_id: "9001" }) };
      if (table === "secrets") return { select: () => chain({ value_enc: "tok-ig" }) };
      if (table === "contacts") return { select: () => chain({ name: "Ana" }) };
      if (table === "messages") return {
        select: () => { const q: Record<string, unknown> = { eq: (c: string, v: unknown) => { db.inboundFilters[c] = v; return q; }, order: () => q, limit: () => q, maybeSingle: async () => ({ data: db.lastInbound ? { created_at: db.lastInbound } : null, error: null }) }; return q; },
        insert: (row: Record<string, unknown>) => { db.inserts.push(row); return { select: () => ({ single: async () => ({ data: { id: db.inserts.length }, error: null }) }) }; },
        update: (patch: Record<string, unknown>) => ({ eq: async () => { db.updates.push(patch); return { data: null, error: null }; } }),
      };
      throw new Error(`tabela inesperada: ${table}`);
    },
  }),
}));
vi.mock("@/lib/secrets", () => ({ decrypt: (v?: string | null) => v ?? null }));

import { decideWindowSend, HOUR_MS, INSTAGRAM_HUMAN_AGENT_APPROVED, INSTAGRAM_WINDOW, replyWindowState, windowNotice } from "@/lib/channels/reply-window";
import { HUMAN_AGENT_FIELDS, instagram } from "@/lib/channels/instagram";
const { deliverToChannel } = await import("@/lib/core");

describe("replyWindowState: limites exatos (exclusivos)", () => {
  const at = (ageMs: number) => replyWindowState(ago(ageMs), INSTAGRAM_WINDOW, NOW).state;
  it("24 h: um milissegundo antes ainda é padrão; exatamente 24 h já é humano", () => {
    expect(at(0)).toBe("padrao");
    expect(at(24 * H - 1)).toBe("padrao");
    expect(at(24 * H)).toBe("humano");
    expect(at(24 * H + 1)).toBe("humano");
  });
  it("7 dias: um milissegundo antes ainda é humano; exatamente 7 dias já é fechada", () => {
    expect(at(7 * D - 1)).toBe("humano");
    expect(at(7 * D)).toBe("fechada");
    expect(at(30 * D)).toBe("fechada");
  });
  it("sem mensagem do cliente, data inválida: fechada; relógio adiantado: padrão", () => {
    for (const bad of [null, undefined, "", "lixo"]) expect(replyWindowState(bad, INSTAGRAM_WINDOW, NOW).state).toBe("fechada");
    expect(replyWindowState(new Date(NOW + 5 * 60000).toISOString(), INSTAGRAM_WINDOW, NOW).state).toBe("padrao");
  });
  it("fuso horário não muda a conta: o mesmo instante com offsets diferentes dá o mesmo estado e os mesmos prazos", () => {
    const utc = "2026-10-10T15:00:00.000Z", sp = "2026-10-10T12:00:00.000-03:00", tokyo = "2026-10-11T00:00:00+09:00";
    const w = [utc, sp, tokyo].map((t) => replyWindowState(t, INSTAGRAM_WINDOW, NOW));
    expect(w.map((x) => x.state)).toEqual(["humano", "humano", "humano"]);
    expect(new Set(w.map((x) => x.standardEndsAt)).size).toBe(1);
    expect(w[0].standardEndsAt).toBe("2026-10-11T15:00:00.000Z");
    expect(w[0].humanEndsAt).toBe("2026-10-17T15:00:00.000Z");
  });
  it("virada de horário de verão/dia civil não interfere: sempre 24 h e 168 h corridas", () => {
    expect(INSTAGRAM_WINDOW).toEqual({ standardMs: 24 * HOUR_MS, humanMs: 168 * HOUR_MS });
  });
});

describe("decideWindowSend", () => {
  const w = (ageMs: number | null) => replyWindowState(ageMs === null ? null : ago(ageMs), INSTAGRAM_WINDOW, NOW);
  it("dentro das 24 h: todos enviam, sem tag", () => {
    expect(decideWindowSend(w(H), false)).toEqual({ ok: true, humanAgent: false });
    expect(decideWindowSend(w(H), true)).toEqual({ ok: true, humanAgent: false });
  });
  it("entre 24 h e 7 dias: só humano, com tag; IA/automação bloqueadas", () => {
    expect(decideWindowSend(w(2 * D), true)).toEqual({ ok: true, humanAgent: true });
    expect(decideWindowSend(w(2 * D), false)).toMatchObject({ ok: false, error: expect.stringContaining("só um atendente") });
  });
  it("depois de 7 dias ou sem mensagem do cliente: bloqueia até o humano, com mensagem clara", () => {
    expect(decideWindowSend(w(8 * D), true)).toMatchObject({ ok: false, error: expect.stringContaining("nova mensagem") });
    expect(decideWindowSend(w(8 * D), false).ok).toBe(false);
    expect(decideWindowSend(w(null), true)).toMatchObject({ ok: false, error: expect.stringContaining("ainda não enviou") });
  });
  it("avisos da tela: info, aviso com prazo (e sem promoção) e bloqueio", () => {
    const fmt = (iso: string) => `<${iso.slice(0, 10)}>`;
    expect(windowNotice(w(H), fmt)?.tone).toBe("info");
    const warn = windowNotice(w(2 * D), fmt, true)!; // recurso aprovado pela Meta
    expect(warn.tone).toBe("warn");
    expect(warn.text).toContain("<2026-10-16>");
    expect(warn.text).toContain("promoções");
    expect(windowNotice(w(9 * D), fmt)).toMatchObject({ tone: "block", text: expect.stringContaining("nova mensagem") });
    expect(windowNotice(w(null), fmt)?.tone).toBe("block");
  });
  it("aviso do Human Agent: enquanto a Meta não aprova, só avisa (não bloqueia); a chave começa desligada e o envio continua liberado", () => {
    const fmt = (iso: string) => iso;
    expect(INSTAGRAM_HUMAN_AGENT_APPROVED).toBe(false);
    const aviso = windowNotice(w(2 * D), fmt)!; // padrão da chave: ainda não aprovado
    expect(aviso.tone).toBe("warn");
    expect(aviso.text).toContain("ainda não liberou");
    expect(aviso.text).not.toBe(windowNotice(w(2 * D), fmt, true)!.text);
    // dentro das 24 h e depois de 7 dias o aviso não muda com a chave
    expect(windowNotice(w(H), fmt, false)).toEqual(windowNotice(w(H), fmt, true));
    expect(windowNotice(w(9 * D), fmt, false)).toEqual(windowNotice(w(9 * D), fmt, true));
    // o envio do atendente nesta faixa segue permitido (a Meta decide)
    expect(decideWindowSend(w(2 * D), true)).toEqual({ ok: true, humanAgent: true });
  });
});

describe("adaptador: tag human_agent", () => {
  const bodies: Record<string, unknown>[] = [];
  beforeEach(() => { bodies.length = 0; vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return Response.json({ message_id: "mid.1" }); })); });
  afterEach(() => vi.unstubAllGlobals());
  const auth = { token: "tok", account: "1" };
  it("só com humanAgent === true a tag vai; sem ele (ou com valor estranho) o corpo é o normal", async () => {
    await instagram.send(auth, "9001", { text: "oi", humanAgent: true });
    expect(bodies[0]).toEqual({ recipient: { id: "9001" }, message: { text: "oi" }, ...HUMAN_AGENT_FIELDS });
    expect(HUMAN_AGENT_FIELDS).toEqual({ messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" });
    bodies.length = 0;
    await instagram.send(auth, "9001", { text: "oi" });
    await instagram.send(auth, "9001", { text: "oi", humanAgent: "true" as unknown as boolean });
    for (const b of bodies) expect(b).toEqual({ recipient: { id: "9001" }, message: { text: "oi" } });
  });
  it("texto longo e imagem: todas as partes levam a tag", async () => {
    await instagram.send(auth, "9001", { text: ("palavra ".repeat(300)).trim(), imageUrl: "https://cdn.naya.test/a.png", humanAgent: true });
    expect(bodies.length).toBeGreaterThan(2);
    for (const b of bodies) expect(b).toMatchObject(HUMAN_AGENT_FIELDS);
  });
  it("falha no meio (imagem já enviada, texto recusado): uncertain, avisa que parte saiu e não reenvia sozinho", async () => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return ++n === 1 ? Response.json({ message_id: "mid.img" }) : Response.json({ error: { message: "x", code: 2 } }, { status: 503 }); }));
    const r = await instagram.send(auth, "9001", { text: "legenda", imageUrl: "https://cdn.naya.test/a.png" });
    expect(r).toMatchObject({ ok: false, reason: "uncertain", error: expect.stringContaining("parte da mensagem já foi enviada") });
    expect(bodies).toHaveLength(2);
  });
  it("sem resposta da Meta: uncertain com aviso de que pode ter sido entregue", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("timeout"); }));
    expect(await instagram.send(auth, "9001", { text: "oi" })).toMatchObject({ ok: false, reason: "uncertain", error: expect.stringContaining("pode ter sido entregue") });
  });
  it("áudio sem texto não finge que enviou", async () => {
    expect(await instagram.send(auth, "9001", { text: "", audio: { data: new Uint8Array([1]), mime: "audio/webm", filename: "a.webm" } })).toMatchObject({ ok: false, error: expect.stringContaining("áudio") });
    expect(bodies).toHaveLength(0);
  });
  it("declara a janela de 24 h / 7 dias", () => {
    expect(instagram.replyWindow).toEqual({ standardMs: 24 * H, humanMs: 7 * D });
  });
});

describe("deliverToChannel (Instagram): janela no servidor", () => {
  const calls: Record<string, unknown>[] = [];
  let metaResponse: () => Response;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
    calls.length = 0; db.inserts.length = 0; db.updates.length = 0; db.hiddenConversation = false; db.inboundFilters = {};
    metaResponse = () => Response.json({ message_id: "mid.out" });
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init: RequestInit) => { calls.push(JSON.parse(String(init.body))); return metaResponse(); }));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("dentro de 24 h: IA/automação e humano enviam normalmente, sem tag", async () => {
    db.lastInbound = ago(2 * H);
    expect(await deliverToChannel("emp-1", "conv-1", { text: "Olá" }, undefined, { reactive: true })).toMatchObject({ ok: true });
    expect(await deliverToChannel("emp-1", "conv-1", { text: "Olá" }, undefined, { reactive: true, humanAgent: true })).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c).not.toHaveProperty("tag");
  });
  it("entre 24 h e 7 dias: humano envia com a tag human_agent", async () => {
    db.lastInbound = ago(3 * D);
    expect(await deliverToChannel("emp-1", "conv-1", { text: "Resposta do atendente" }, undefined, { reactive: true, humanAgent: true })).toMatchObject({ ok: true });
    expect(calls[0]).toMatchObject({ recipient: { id: "9001" }, message: { text: "Resposta do atendente" }, ...HUMAN_AGENT_FIELDS });
  });
  it("entre 24 h e 7 dias: IA, automação, campanha (sem a opção) são bloqueadas, sem chamar a Meta, com reason window", async () => {
    db.lastInbound = ago(3 * D);
    for (const opts of [undefined, { reactive: true }, { transactional: true }]) {
      const r = await deliverToChannel("emp-1", "conv-1", { text: "Promoção!" }, { author: "sistema" }, opts);
      expect(r).toMatchObject({ ok: false, reason: "window" });
    }
    expect(calls).toHaveLength(0);
    expect(db.updates.every((u) => u.delivery_status === "falhou")).toBe(true); // o histórico mostra que não saiu
  });
  it("humanAgent dentro da própria mensagem (Outbound) nunca vale: só a opção do servidor", async () => {
    db.lastInbound = ago(3 * D);
    const r = await deliverToChannel("emp-1", "conv-1", { text: "forjada", humanAgent: true }, undefined, { reactive: true });
    expect(r).toMatchObject({ ok: false, reason: "window" });
    expect(calls).toHaveLength(0);
    db.lastInbound = ago(H);
    await deliverToChannel("emp-1", "conv-1", { text: "dentro", humanAgent: true }, undefined, { reactive: true });
    expect(calls[0]).not.toHaveProperty("tag");
  });
  it("depois de 7 dias (ou sem mensagem do cliente): bloqueia até o humano, sem chamar a Meta", async () => {
    for (const last of [ago(7 * D), ago(30 * D), null]) {
      db.lastInbound = last;
      const r = await deliverToChannel("emp-1", "conv-1", { text: "oi" }, undefined, { reactive: true, humanAgent: true });
      expect(r).toMatchObject({ ok: false, reason: "window" });
    }
    expect(calls).toHaveLength(0);
  });
  it("a janela é lida só desta empresa e desta conversa, e só de mensagens recebidas do cliente", async () => {
    db.lastInbound = ago(H);
    await deliverToChannel("emp-1", "conv-1", { text: "oi" }, undefined, { reactive: true });
    expect(db.inboundFilters).toMatchObject({ client_id: "emp-1", conversation_id: "conv-1", direction: "in", author: "contato" });
  });
  it("conversa de outra empresa: não envia nada", async () => {
    db.hiddenConversation = true; db.lastInbound = ago(H);
    expect(await deliverToChannel("emp-2", "conv-1", { text: "oi" }, undefined, { reactive: true, humanAgent: true })).toBeNull();
    expect(calls).toHaveLength(0);
  });
  it("falhas da Meta no envio humano com tag: recusa definitiva, temporária e sem resposta, nunca reenviadas sozinhas", async () => {
    db.lastInbound = ago(3 * D);
    const send = () => deliverToChannel("emp-1", "conv-1", { text: "oi" }, undefined, { reactive: true, humanAgent: true });
    metaResponse = () => Response.json({ error: { message: "tag not allowed", code: 100 } }, { status: 400 });
    const def = await send(); expect(def).toMatchObject({ ok: false }); expect(def && !def.ok && def.reason).toBeUndefined();
    metaResponse = () => Response.json({ error: { message: "outside window", code: 10, error_subcode: 2534022 } }, { status: 400 });
    expect(await send()).toMatchObject({ ok: false, reason: "window" });
    metaResponse = () => Response.json({ error: { message: "x", code: 2 } }, { status: 503 });
    expect(await send()).toMatchObject({ ok: false, reason: "transient" });
    expect(calls).toHaveLength(3); // uma tentativa por envio
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("timeout"); }));
    expect(await send()).toMatchObject({ ok: false, reason: "uncertain" });
  });
});

describe("painel: o motivo da recusa fica visível", () => {
  it("as duas ações do atendente gravam delivery_error quando o canal recusa (janela fechada ou recusa da Meta)", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../../src/app/c/[slug]/actions.ts", import.meta.url), "utf8");
    expect(src.match(/delivery_error: sent\.error\.slice\(0, 300\)/g)).toHaveLength(2);
    const page = (await import("node:fs")).readFileSync(new URL("../../src/app/c/[slug]/conversas/page.tsx", import.meta.url), "utf8");
    expect(page).toMatch(/não entregue\{error \?/);
  });
});
