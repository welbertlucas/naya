// F10: a resposta da Naya que não saiu pelo canal não pode sumir em silêncio: a conversa vai para a equipe, uma vez só e sem reenvio automático.
// Banco, adaptador e gateway simulados: nenhum envio real, nenhuma IA.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelAdapter, Inbound, SendResult } from "@/lib/channels/adapter";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: new Map<string, Record<string, unknown>[]>(), seq: 0, failTable: null as string | null, failInsert: null as string | null, parked: [] as unknown[][] }));
const rows = (t: string) => (h.tables.get(t) ?? h.tables.set(t, []).get(t)!);
function builder(table: string) {
  const st = { op: "select", payload: null as Row | null, filters: [] as ((r: Row) => boolean)[], head: false };
  const run = (): Row[] => {
    if (h.failTable === table) throw new Error("banco fora do ar");
    if (st.op === "insert" && h.failInsert === table) return [];
    if (st.op === "insert") { const made = { id: `id-${++h.seq}`, created_at: new Date().toISOString(), ...st.payload! }; rows(table).push(made); return [made]; }
    const hit = rows(table).filter((r) => st.filters.every((f) => f(r)));
    if (st.op === "update") hit.forEach((r) => Object.assign(r, st.payload));
    return hit;
  };
  const q: Record<string, unknown> = {
    select: (_c?: string, o?: { head?: boolean }) => { st.head = !!o?.head; return q; },
    insert: (p: Row) => { st.op = "insert"; st.payload = p; return q; },
    update: (p: Row) => { st.op = "update"; st.payload = p; return q; },
    eq: (c: string, v: unknown) => { st.filters.push((r) => r[c] === v); return q; },
    neq: (c: string, v: unknown) => { st.filters.push((r) => r[c] !== v); return q; },
    gte: (c: string, v: string) => { st.filters.push((r) => String(r[c]) >= v); return q; },
    order: () => q, limit: () => q,
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }), single: async () => ({ data: run()[0] ?? null, error: null }),
    then: (ok: (v: unknown) => unknown) => { const d = run(); return Promise.resolve({ data: st.head ? null : d, error: null, count: d.length }).then(ok); },
  };
  return q;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder, storage: { from: () => ({ upload: async () => ({ error: null }) }) } }) }));
// Contexto de resposta e fala simulados: os caminhos testados aqui (descadastro e áudio sem transcrição) respondem antes de usar a IA.
vi.mock("@/lib/reply-data", () => ({ aiRuntime: async () => ({ chain: [], underBudget: false, voiceReply: false, voiceGender: "f" }), loadReplyContext: async () => ({ knowledge: {}, settings: {}, chunks: [] }) }));
vi.mock("@/lib/speech", () => ({ recognize: vi.fn(async () => null), synthesize: vi.fn(async () => null), speechConfigured: () => false }));

// Fila de reprocesso (F10): aqui só se confere QUANDO a mensagem é guardada.
vi.mock("@/lib/inbound-failures", () => ({ parkInbound: async (...a: unknown[]) => { h.parked.push(a); } }));

// Nova tentativa da resposta da IA (F10): sem esperar de verdade nos testes.
vi.mock("@/lib/reply-send", async (orig) => {
  const actual = await orig<typeof import("@/lib/reply-send")>();
  return { ...actual, sendReplyWithRetry: (send: Parameters<typeof actual.sendReplyWithRetry>[0]) => actual.sendReplyWithRetry(send, async () => undefined) };
});

type Conv = { id: string; client_id: string; status: string; handoff_at: string | null; summary: string | null };
const convs = () => rows("conversations") as unknown as Conv[];

import { escalateUndeliveredReply, handleInbound } from "@/lib/core";
import { replyNotDeliveredSummary } from "@/lib/core-rules";
import { needsHandoffAfterSend, sendReply } from "@/lib/reply-send";
import { evolutionDriver } from "@/lib/gateway/evolution";
import { whatsappGateway } from "@/lib/channels/whatsapp-gateway";

const conv = (status = "ia"): Conv => ({ id: "c1", client_id: "e1", status, handoff_at: null, summary: null });
beforeEach(() => { h.tables.clear(); h.seq = 0; h.failTable = null; h.failInsert = null; h.parked.length = 0; h.tables.set("conversations", [conv()]); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("F10: transferência quando a resposta não sai", () => {
  it("falha definitiva: vai para a equipe com o resumo de 'não entregue'", async () => {
    const s = await escalateUndeliveredReply("e1", "c1");
    expect(s).toBe(replyNotDeliveredSummary());
    expect(convs()[0]).toMatchObject({ status: "humano", summary: s });
    expect(convs()[0].handoff_at).toBeTruthy();
  });
  it("falha temporária: sem nova tentativa na hora da conversa, também vai para a equipe", async () => {
    expect(await escalateUndeliveredReply("e1", "c1", "transient")).toBe(replyNotDeliveredSummary("transient"));
    expect(convs()[0].status).toBe("humano");
  });
  it("envio incerto: resumo próprio, diz que NÃO foi reenviado e pede conferência", async () => {
    const s = await escalateUndeliveredReply("e1", "c1", "uncertain");
    expect(s).toMatch(/Não foi possível confirmar/);
    expect(s).toMatch(/não foi reenviada/);
    expect(s).not.toBe(replyNotDeliveredSummary());
  });
  it("sem duplicar: conversa que já está com a equipe não é tocada de novo", async () => {
    h.tables.set("conversations", [{ ...conv("humano"), summary: "resumo da equipe", handoff_at: "2026-10-10T10:00:00Z" }]);
    expect(await escalateUndeliveredReply("e1", "c1")).toBeNull();
    expect(convs()[0]).toMatchObject({ summary: "resumo da equipe", handoff_at: "2026-10-10T10:00:00Z" });
  });
  it("só mexe na conversa da própria empresa", async () => {
    expect(await escalateUndeliveredReply("outra", "c1")).toBeNull();
    expect(convs()[0].status).toBe("ia");
  });
});

describe("F10: quando a equipe deve assumir", () => {
  const ok = { ok: true as const, externalId: "x" };
  it("cliente já respondido nesta mensagem: não transfere", () => expect(needsHandoffAfterSend({ ok: false, error: "e" }, true)).toBe(false));
  it("envio com sucesso: não transfere", () => expect(needsHandoffAfterSend(ok, false)).toBe(false));
  it("bloqueio de propósito do modo teste: não transfere (comportamento de antes)", () => expect(needsHandoffAfterSend({ ok: false, error: "x", blocked: true }, false)).toBe(false));
  it("falha de envio, cliente sem resposta: transfere (definitiva, temporária e incerta)", () => {
    for (const reason of [undefined, "transient", "uncertain", "window"] as const) expect(needsHandoffAfterSend({ ok: false, error: "e", reason }, false)).toBe(true);
  });
  it("sendReply marca o bloqueio do modo teste como blocked e não chama o canal", async () => {
    const send = vi.fn();
    const ad = { kind: "x", capabilities: { maxText: 4000, buttons: false, audio: true }, send, typing: async () => undefined, parse: () => null } as unknown as ChannelAdapter;
    const r = await sendReply({} as never, ad, { token: "t", account: null }, { email: null, whatsapp: null }, { clientId: "e1", conversationId: "c1", channel: { id: "k", kind: "whatsapp" }, to: "x" }, "Oi", null, true);
    expect(r).toMatchObject({ ok: false, blocked: true });
    expect(send).not.toHaveBeenCalled();
  });
  it("sem reenvio automático: um envio incerto chama o canal uma única vez", async () => {
    const send = vi.fn(async () => ({ ok: false as const, error: "t", reason: "uncertain" as const }));
    const ad = { kind: "x", capabilities: { maxText: 4000, buttons: false, audio: true }, send, typing: async () => undefined, parse: () => null } as unknown as ChannelAdapter;
    const r = await sendReply({} as never, ad, { token: "t", account: null }, null, { clientId: "e1", conversationId: "c1", channel: { id: "k", kind: "whatsapp" }, to: "x" }, "Oi", null, true);
    expect(r).toMatchObject({ ok: false, reason: "uncertain" });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("F10: classificação das falhas do gateway (mesmo padrão da Meta)", () => {
  const A = { baseUrl: "https://gw.exemplo.test", instance: "naya-teste", token: "token-de-teste-1234567890" };
  const resp = (status: number) => (async () => new Response("{}", { status })) as unknown as typeof fetch;
  it("429 e 5xx: temporária", async () => {
    for (const s of [429, 500, 502, 503]) expect(await evolutionDriver.sendText(A, "5511", "oi", resp(s))).toMatchObject({ ok: false, reason: "transient" });
  });
  it("4xx: definitiva (sem reason)", async () => {
    for (const s of [400, 401, 404]) { const r = await evolutionDriver.sendText(A, "5511", "oi", resp(s)); expect(r.ok).toBe(false); expect("reason" in r).toBe(false); }
  });
  it("sem resposta (rede/tempo esgotado): incerta, nunca reenviada sozinha", async () => {
    const down = (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch;
    expect(await evolutionDriver.sendText(A, "5511", "oi", down)).toMatchObject({ ok: false, reason: "uncertain" });
    expect(await evolutionDriver.sendVoice(A, "5511", { data: new Uint8Array([1]), mime: "audio/ogg" }, down)).toMatchObject({ ok: false, reason: "uncertain" });
  });
  it("texto em partes: a 1ª saiu e a 2ª falhou (5xx) = incerta, sem nova tentativa; sem parte enviada, mantém a classificação", async () => {
    const creds = JSON.stringify(A);
    const big = { text: `${"a".repeat(4000)} ${"b".repeat(4000)}` };
    let n = 0;
    const partial = vi.fn(async () => (++n === 1 ? new Response(JSON.stringify({ key: { id: "ID1" } }), { status: 201 }) : new Response("{}", { status: 503 })));
    vi.stubGlobal("fetch", partial);
    expect(await whatsappGateway.send({ token: creds, account: null }, "5511", big)).toMatchObject({ ok: false, reason: "uncertain" });
    expect(partial).toHaveBeenCalledTimes(2); // 2 partes, nenhuma repetição
    const first = vi.fn(async () => new Response("{}", { status: 503 }));
    vi.stubGlobal("fetch", first);
    expect(await whatsappGateway.send({ token: creds, account: null }, "5511", big)).toMatchObject({ ok: false, reason: "transient" });
    expect(first).toHaveBeenCalledTimes(1); // parou na 1ª parte
    n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++n === 1 ? new Response(JSON.stringify({ key: { id: "ID1" } }), { status: 201 }) : new Response("{}", { status: 400 }))));
    expect(await whatsappGateway.send({ token: creds, account: null }, "5511", big)).toMatchObject({ ok: false, reason: "uncertain" }); // mesmo 4xx na 2ª: a 1ª já saiu
    vi.unstubAllGlobals();
  });
  it("o adaptador do WhatsApp (gateway) repassa a classificação ao núcleo", async () => {
    const creds = JSON.stringify(A);
    vi.stubGlobal("fetch", resp(503));
    expect(await whatsappGateway.send({ token: creds, account: null }, "5511", { text: "oi" })).toMatchObject({ ok: false, reason: "transient" });
    vi.stubGlobal("fetch", (async () => { throw new Error("x"); }) as unknown as typeof fetch);
    expect(await whatsappGateway.send({ token: creds, account: null }, "5511", { text: "oi" })).toMatchObject({ ok: false, reason: "uncertain" });
    vi.unstubAllGlobals();
  });
});

// Caminho real do núcleo (handleInbound): banco em memória, adaptador simulado, sem IA, sem rede. VERCEL_ENV=production tira o modo teste do caminho.
describe("F10: handleInbound com falha no envio da resposta", () => {
  const CLIENT = "e1", CH = { id: "canal-1", client_id: CLIENT, kind: "whatsapp", external_id: "x" };
  let n = 0;
  const optOut = (): Inbound => ({ externalId: `m${++n}`, from: { id: "5511900000001", name: "Ana" }, chatId: "5511900000001", kind: "texto", text: "parar" });
  const hello = (): Inbound => ({ ...optOut(), text: "oi, tudo bem?" });
  const audioIn = (): Inbound => ({ externalId: `m${++n}`, from: { id: "5511900000001", name: "Ana" }, chatId: "5511900000001", kind: "audio", text: "" });
  const mk = (result: SendResult) => {
    const send = vi.fn(async () => result);
    return { send, adapter: { kind: "whatsapp", capabilities: { maxText: 4000, buttons: false, audio: true }, send, typing: async () => undefined, parse: () => null } as unknown as ChannelAdapter };
  };
  const auth = { token: "t", account: null };
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    h.tables.clear(); h.seq = 0;
    h.tables.set("clients", [{ id: CLIENT, slug: "teste", name: "Empresa Teste" }]);
    h.tables.set("contact_identities", [{ client_id: CLIENT, channel_kind: "whatsapp", external_id: "5511900000001", contact_id: "contato-1" }]);
    h.tables.set("contacts", [{ id: "contato-1", client_id: CLIENT }]);
    h.tables.set("conversations", [{ id: "conv-1", client_id: CLIENT, contact_id: "contato-1", channel_id: CH.id, status: "ia", handoff_at: null, summary: null, last_message_at: "2026-10-10T00:00:00Z" }]);
  });
  const conv1 = () => rows("conversations")[0] as unknown as Conv & { summary: string | null };
  const outMsgs = () => rows("messages").filter((m) => m.direction === "out");

  it("falha definitiva: conversa vai para a equipe com o resumo de 'não entregue'; mensagem fica 'falhou'", async () => {
    const { adapter, send } = mk({ ok: false, error: "HTTP 400" });
    expect(await handleInbound(CH, adapter, auth, optOut())).toBe("saiu");
    expect(send).toHaveBeenCalledTimes(1);
    expect(conv1()).toMatchObject({ status: "humano", summary: replyNotDeliveredSummary() });
    expect(conv1().handoff_at).toBeTruthy();
    expect(outMsgs()).toHaveLength(1);
    expect(outMsgs()[0].delivery_status).toBe("falhou");
  });
  it("falha ANTES de gravar a mensagem de entrada: o erro continua subindo e a mensagem vai para a fila de reprocesso", async () => {
    h.failTable = "contact_identities";
    const { adapter } = mk({ ok: true, externalId: "x" });
    await expect(handleInbound(CH, adapter, auth, optOut())).rejects.toThrow("banco fora do ar");
    expect(h.parked).toHaveLength(1);
    expect(h.parked[0][1]).toMatchObject({ externalId: expect.any(String) });
  });
  it("falha DEPOIS de gravar a entrada não vai para a fila (a mensagem já está na conversa)", async () => {
    const { adapter } = mk({ ok: true, externalId: "x" });
    await handleInbound(CH, adapter, auth, optOut());
    expect(h.parked).toHaveLength(0);
  });
  it("falha temporária persistente: 3 chamadas ao canal (1 + 2 novas tentativas) e só então vai para a equipe", async () => {
    const { adapter, send } = mk({ ok: false, error: "HTTP 503", reason: "transient" });
    await handleInbound(CH, adapter, auth, optOut());
    expect(conv1()).toMatchObject({ status: "humano", summary: replyNotDeliveredSummary("transient") });
    expect(send).toHaveBeenCalledTimes(3);
    expect(outMsgs()).toHaveLength(1); // uma só linha de saída, marcada como falhou
  });
  it("falha temporária que passa na 2ª tentativa: resposta entregue, conversa segue com a IA, sem resumo", async () => {
    const { adapter, send } = mk({ ok: false, error: "HTTP 503", reason: "transient" });
    send.mockResolvedValueOnce({ ok: false, error: "HTTP 503", reason: "transient" }).mockResolvedValue({ ok: true, externalId: "ext-2" });
    await handleInbound(CH, adapter, auth, optOut());
    expect(send).toHaveBeenCalledTimes(2);
    expect(conv1()).toMatchObject({ status: "ia", summary: null, handoff_at: null });
    expect(outMsgs()[0].delivery_status).toBe("enviada");
  });
  it("envio incerto: resumo de 'não foi possível confirmar', nada reenviado", async () => {
    const { adapter, send } = mk({ ok: false, error: "sem resposta", reason: "uncertain" });
    await handleInbound(CH, adapter, auth, optOut());
    expect(conv1().summary).toBe(replyNotDeliveredSummary("uncertain"));
    expect(conv1().summary).toMatch(/não foi reenviada/);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("resposta entregue: a conversa continua com a IA e sem resumo", async () => {
    const { adapter } = mk({ ok: true, externalId: "ext-1" });
    await handleInbound(CH, adapter, auth, optOut());
    expect(conv1()).toMatchObject({ status: "ia", summary: null, handoff_at: null });
    expect(outMsgs()[0].delivery_status).toBe("enviada");
  });
  it("modo teste ligado e SEM destino de teste: a resposta da IA a quem escreveu volta direto ao remetente (resposta reativa; não é bloqueada nem redirecionada)", async () => {
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("TEST_MODE_EMAIL", "dono@teste.example"); vi.stubEnv("TEST_MODE_WHATSAPP", "");
    const { adapter, send } = mk({ ok: true, externalId: "x" });
    await handleInbound(CH, adapter, auth, optOut());
    expect(send).toHaveBeenCalledTimes(1);
    const call = (send.mock.calls as unknown as unknown[][])[0];
    expect(call[1]).toBe("5511900000001"); // o remetente da mensagem recebida
    expect(String((call[2] as { text: string }).text)).not.toMatch(/^\[teste/); // sem etiqueta de teste
    expect(conv1()).toMatchObject({ status: "ia", summary: null });
    expect(outMsgs()[0].delivery_status).toBe("enviada");
  });
  it("modo teste com destino de teste configurado: a resposta da IA continua indo ao remetente, nunca ao telefone de teste", async () => {
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("TEST_MODE_WHATSAPP", "5561900000000");
    const { adapter, send } = mk({ ok: true, externalId: "x" });
    await handleInbound(CH, adapter, auth, optOut());
    const to = (send.mock.calls as unknown as unknown[][])[0][1];
    expect(to).toBe("5511900000001"); expect(to).not.toBe("5561900000000");
  });
  it("sem repasse duplicado: depois da transferência, nova mensagem não gera resposta nem novo repasse", async () => {
    const { adapter, send } = mk({ ok: false, error: "HTTP 400" });
    await handleInbound(CH, adapter, auth, optOut());
    const { handoff_at, summary } = conv1();
    expect(await handleInbound(CH, adapter, auth, hello())).toBe("com a equipe");
    expect(send).toHaveBeenCalledTimes(1);
    expect(conv1()).toMatchObject({ status: "humano", handoff_at, summary });
  });
  it("conversa que já estava com a equipe: o aviso de descadastro que falha não regrava o resumo nem o horário do repasse", async () => {
    conv1().status = "humano"; conv1().summary = "resumo da equipe"; conv1().handoff_at = "2026-10-10T10:00:00Z";
    const { adapter, send } = mk({ ok: false, error: "x" });
    await handleInbound(CH, adapter, auth, optOut()); // o descadastro responde mesmo com a equipe atendendo (regra existente)
    expect(send).toHaveBeenCalledTimes(1);
    expect(conv1()).toMatchObject({ status: "humano", summary: "resumo da equipe", handoff_at: "2026-10-10T10:00:00Z" });
  });
  it("áudio sem transcrição + aviso ao cliente que falha: o resumo da equipe mantém o motivo da entrega", async () => {
    const { adapter } = mk({ ok: false, error: "HTTP 500", reason: "transient" });
    expect(await handleInbound(CH, adapter, auth, audioIn())).toBe("áudio não baixado");
    expect(conv1().status).toBe("humano");
    expect(conv1().summary).toContain(replyNotDeliveredSummary("transient"));
    expect(conv1().summary).toContain("Áudio não processado");
  });
  it("áudio sem transcrição com o aviso entregue: resumo só do áudio, como antes", async () => {
    const { adapter } = mk({ ok: true, externalId: "ok" });
    await handleInbound(CH, adapter, auth, audioIn());
    expect(conv1().summary).toMatch(/^⚠️ Áudio não processado/);
    expect(conv1().summary).not.toContain("não foi entregue");
  });
});
