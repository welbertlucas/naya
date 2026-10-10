// Webhook do WhatsApp (Meta): verificação GET com a chave de link atual e a legada, e POST com os três estados de credencial do canal
// (ok, sem credencial, ilegível). Banco em memória, sem rede, sem IA; handleInbound é um espião.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac, createCipheriv, randomBytes } from "node:crypto";
vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  channels: [] as { id: string; client_id: string; kind: string; external_id: string; status: string; active: boolean }[],
  secrets: new Map<string, string>(),
  secretQueries: 0,
  pending: [] as Promise<unknown>[],
  handleInbound: vi.fn(async () => undefined),
  recordDelivery: vi.fn(async () => undefined),
}));
vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => { h.pending.push(fn()); } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => table === "channels"
      ? { select: () => ({ eq: () => ({ in: async (_c: string, ids: string[]) => ({ data: h.channels.filter((c) => ids.includes(c.external_id)), error: null }) }) }) }
      : { select: () => { h.secretQueries++; let owner = ""; const q: Record<string, unknown> = {
          eq: (col: string, v: string) => { if (col === "owner_id") owner = v; return q; },
          maybeSingle: async () => ({ data: h.secrets.has(owner) ? { value_enc: h.secrets.get(owner) } : null, error: null }),
        }; return q; } },
  }),
}));
vi.mock("@/lib/core", async (orig) => ({ ...(await orig<typeof import("@/lib/core")>()), handleInbound: h.handleInbound, recordDelivery: h.recordDelivery }));

import { GET, POST } from "@/app/api/webhooks/whatsapp/route";
import { whatsappVerifyToken } from "@/lib/channels/whatsapp";
import { encrypt } from "@/lib/secrets";

const SAVED = { s: process.env.NAYA_SECRET, l: process.env.NAYA_LINK_SECRET, m: process.env.META_APP_SECRET };
const derive = (raw: string) => createHmac("sha256", raw).update("naya-whatsapp-webhook").digest("hex").slice(0, 32);
const get = (token: string | null, mode = "subscribe") =>
  GET(new Request(`https://naya.test/api/webhooks/whatsapp?hub.mode=${mode}&hub.challenge=abc123${token === null ? "" : `&hub.verify_token=${encodeURIComponent(token)}`}`));

beforeEach(() => {
  process.env.NAYA_SECRET = "dGVzdGV0ZXN0ZXRlc3RldGVzdGV0ZXN0ZXRlc3RldGU="; delete process.env.NAYA_LINK_SECRET; process.env.META_APP_SECRET = "meta-app-secret-teste";
  h.channels = []; h.secrets.clear(); h.secretQueries = 0; h.pending.length = 0; h.handleInbound.mockClear(); h.recordDelivery.mockClear();
});
afterEach(() => {
  for (const [k, v] of [["NAYA_SECRET", SAVED.s], ["NAYA_LINK_SECRET", SAVED.l], ["META_APP_SECRET", SAVED.m]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  vi.restoreAllMocks();
});

describe("GET: verificação do webhook pela Meta", () => {
  it("sem NAYA_LINK_SECRET: a senha derivada da NAYA_SECRET abre e devolve o challenge", async () => {
    const r = await get(whatsappVerifyToken());
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("abc123");
  });
  it("token inválido, vazio, ausente ou modo errado: 403", async () => {
    expect((await get("token-errado")).status).toBe(403);
    expect((await get("")).status).toBe(403);
    expect((await get(null)).status).toBe(403);
    expect((await get(whatsappVerifyToken(), "unsubscribe")).status).toBe(403);
  });
  it("com NAYA_LINK_SECRET: aceita a nova (atual) e a legada (derivada da NAYA_SECRET), recusa outra", async () => {
    const legacyToken = whatsappVerifyToken()!; // emitida antes de existir a chave de link
    process.env.NAYA_LINK_SECRET = "chave-de-link-nova";
    expect(whatsappVerifyToken()).toBe(derive("chave-de-link-nova"));
    expect((await get(derive("chave-de-link-nova"))).status).toBe(200);
    expect((await get(legacyToken)).status).toBe(200);
    expect((await get(derive("qualquer-outra"))).status).toBe(403);
  });
  it("transição: NAYA_LINK_SECRET = chave antiga e NAYA_SECRET nova: o cadastro antigo da Meta segue valendo", async () => {
    process.env.NAYA_SECRET = "chave-antiga"; const registered = whatsappVerifyToken()!;
    process.env.NAYA_LINK_SECRET = "chave-antiga"; process.env.NAYA_SECRET = "dGVzdGV0ZXN0ZXRlc3RldGVzdGV0ZXN0ZXRlc3RldGU=";
    expect((await get(registered)).status).toBe(200);
  });
  it("nenhuma chave configurada: 403, mesmo com token que seria o de chave vazia", async () => {
    delete process.env.NAYA_SECRET;
    expect((await get(derive(""))).status).toBe(403);
  });
});

describe("POST: credencial do canal", () => {
  const body = (...phoneIds: string[]) => JSON.stringify({
    object: "whatsapp_business_account",
    entry: phoneIds.map((id, i) => ({ changes: [{ field: "messages", value: { metadata: { phone_number_id: id }, contacts: [], messages: [{ id: `wamid.${i}`, from: "5511999990000", type: "text", text: { body: "oi" } }] } }] })),
  });
  const statusOnly = (id: string) => JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: id }, statuses: [{ id: "wamid.s1", status: "delivered" }] } }] }],
  });
  const post = async (raw: string, signed = true) => {
    const sig = "sha256=" + createHmac("sha256", process.env.META_APP_SECRET!).update(raw).digest("hex");
    const r = await POST(new Request("https://naya.test/api/webhooks/whatsapp", { method: "POST", body: raw, headers: signed ? { "x-hub-signature-256": sig } : {} }));
    await Promise.all(h.pending);
    return r;
  };
  const channel = (id: string, phone: string) => { h.channels.push({ id, client_id: `cli-${id}`, kind: "whatsapp", external_id: phone, status: "conectado", active: true }); };
  const seal = (raw: Buffer, plain: string) => {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", raw, iv);
    const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");
  };

  it("credencial ok: 200 e a mensagem é tratada", async () => {
    channel("c1", "111"); h.secrets.set("c1", encrypt("token-1"));
    const r = await post(body("111"));
    expect(r.status).toBe(200);
    expect(h.handleInbound).toHaveBeenCalledTimes(1);
  });
  it("sem credencial gravada: 200 (como antes), nada é tratado, log com o id do canal", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    channel("c1", "111");
    const r = await post(body("111"));
    expect(r.status).toBe(200);
    expect(h.handleInbound).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).toContain("canal sem credencial");
  });
  it("credencial existe mas não abre: 503 para a Meta tentar de novo; nada é tratado; log sem segredo", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    channel("c1", "111"); const sealed = seal(randomBytes(32), "token-secreto-9999"); h.secrets.set("c1", sealed);
    const r = await post(body("111"));
    expect(r.status).toBe(503);
    expect(h.handleInbound).not.toHaveBeenCalled();
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("c1");
    for (const secret of [sealed, "token-secreto-9999", process.env.NAYA_SECRET!]) expect(logged).not.toContain(secret);
  });
  it("assinatura inválida ou ausente: 401 antes de qualquer consulta de credencial (503 não vira sinal para quem não é a Meta)", async () => {
    channel("c1", "111"); h.secrets.set("c1", seal(randomBytes(32), "x"));
    expect((await post(body("111"), false)).status).toBe(401);
    expect(h.secretQueries).toBe(0);
    expect(h.handleInbound).not.toHaveBeenCalled();
  });
  it("só status de entrega (sem mensagem) com credencial ilegível: 200, sem pedir reenvio", async () => {
    channel("c1", "111"); h.secrets.set("c1", seal(randomBytes(32), "x"));
    const r = await post(statusOnly("111"));
    expect(r.status).toBe(200);
    expect(h.recordDelivery).toHaveBeenCalledTimes(1);
    expect(h.secretQueries).toBe(0);
  });
  it("dois canais, um legível e outro não: o legível é tratado agora e a resposta é 503 (a repetição é ignorada pelo id externo)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    channel("c1", "111"); h.secrets.set("c1", encrypt("token-1"));
    channel("c2", "222"); h.secrets.set("c2", seal(randomBytes(32), "x"));
    const r = await post(body("111", "222"));
    expect(r.status).toBe(503);
    expect(h.handleInbound).toHaveBeenCalledTimes(1);
  });
  it("número que não é de nenhum canal conectado: 200 e nenhuma consulta de credencial", async () => {
    const r = await post(body("999"));
    expect(r.status).toBe(200);
    expect(h.secretQueries).toBe(0);
  });
  it("sem NAYA_SECRET (erro de configuração) não vira 'sem credencial' nem 200", async () => {
    channel("c1", "111"); h.secrets.set("c1", encrypt("token-1"));
    delete process.env.NAYA_SECRET;
    await expect(post(body("111"))).rejects.toThrow("NAYA_SECRET não configurado");
  });
});
