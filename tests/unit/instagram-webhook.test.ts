// Webhook do Instagram: verificação, assinatura no corpo bruto, roteamento por conta (isolamento entre empresas) e estados da credencial.
// Banco em memória, sem rede, sem IA; handleInbound é um espião.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  channels: [] as { id: string; client_id: string; kind: string; external_id: string; status: string; active: boolean; settings: unknown }[],
  secrets: new Map<string, string>(),
  secretQueries: 0,
  pending: [] as Promise<unknown>[],
  handleInbound: vi.fn(async (...args: unknown[]) => { void args; }),
  refresh: vi.fn(async () => true),
}));
vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => { h.pending.push(fn()); } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => table === "channels"
      ? { select: () => ({ eq: (_c: string, kind: string) => ({ in: async (_k: string, ids: string[]) => ({ data: h.channels.filter((c) => c.kind === kind && ids.includes(c.external_id)), error: null }) }) }) }
      : { select: () => { h.secretQueries++; let owner = ""; const q: Record<string, unknown> = {
          eq: (col: string, v: string) => { if (col === "owner_id") owner = v; return q; },
          maybeSingle: async () => ({ data: h.secrets.has(owner) ? { value_enc: h.secrets.get(owner) } : null, error: null }),
        }; return q; } },
  }),
}));
vi.mock("@/lib/core", async (orig) => ({ ...(await orig<typeof import("@/lib/core")>()), handleInbound: h.handleInbound }));
vi.mock("@/lib/channels/instagram-token", async (orig) => ({ ...(await orig<typeof import("@/lib/channels/instagram-token")>()), refreshInstagramToken: h.refresh }));

import { GET, POST } from "@/app/api/webhooks/instagram/route";
import { instagramVerifyToken } from "@/lib/channels/instagram";
import { encrypt } from "@/lib/secrets";

const SAVED = { s: process.env.NAYA_SECRET, l: process.env.NAYA_LINK_SECRET, i: process.env.INSTAGRAM_APP_SECRET, m: process.env.META_APP_SECRET };
const get = (token: string | null, mode = "subscribe") =>
  GET(new Request(`https://naya.test/api/webhooks/instagram?hub.mode=${mode}&hub.challenge=abc123${token === null ? "" : `&hub.verify_token=${encodeURIComponent(token)}`}`));

beforeEach(() => {
  process.env.NAYA_SECRET = "dGVzdGV0ZXN0ZXRlc3RldGVzdGV0ZXN0ZXRlc3RldGU="; delete process.env.NAYA_LINK_SECRET; process.env.INSTAGRAM_APP_SECRET = "ig-app-secret-teste"; delete process.env.META_APP_SECRET;
  h.channels = []; h.secrets.clear(); h.secretQueries = 0; h.pending.length = 0; h.handleInbound.mockClear(); h.refresh.mockClear();
});
afterEach(() => {
  for (const [k, v] of [["NAYA_SECRET", SAVED.s], ["NAYA_LINK_SECRET", SAVED.l], ["INSTAGRAM_APP_SECRET", SAVED.i], ["META_APP_SECRET", SAVED.m]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  vi.restoreAllMocks();
});

describe("GET: verificação pela Meta", () => {
  it("senha certa devolve o challenge; errada, vazia, ausente ou outro modo: 403", async () => {
    const ok = await get(instagramVerifyToken());
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("abc123");
    expect((await get("errada")).status).toBe(403);
    expect((await get("")).status).toBe(403);
    expect((await get(null)).status).toBe(403);
    expect((await get(instagramVerifyToken(), "unsubscribe")).status).toBe(403);
  });
});

describe("POST", () => {
  const body = (...accounts: string[]) => JSON.stringify({
    object: "instagram",
    entry: accounts.map((id, i) => ({ id, time: 1, messaging: [{ sender: { id: `cli-${i}` }, recipient: { id }, timestamp: 1, message: { mid: `mid.${id}.${i}`, text: "oi" } }] })),
  });
  const post = async (raw: string, signed: string | false = process.env.INSTAGRAM_APP_SECRET!) => {
    const sig = signed ? "sha256=" + createHmac("sha256", signed).update(raw).digest("hex") : null;
    const r = await POST(new Request("https://naya.test/api/webhooks/instagram", { method: "POST", body: raw, headers: sig ? { "x-hub-signature-256": sig } : {} }));
    await Promise.all(h.pending);
    return r;
  };
  const channel = (id: string, account: string, extra: Partial<(typeof h.channels)[number]> = {}) => {
    h.channels.push({ id, client_id: `cli-${id}`, kind: "instagram", external_id: account, status: "conectado", active: true, settings: {}, ...extra });
    h.secrets.set(id, encrypt(`token-${id}`));
  };

  it("assinatura válida: 200 e handleInbound recebe o canal, o token e a mensagem normalizada", async () => {
    channel("c1", "111");
    expect((await post(body("111"))).status).toBe(200);
    expect(h.handleInbound).toHaveBeenCalledTimes(1);
    const [ch, adapter, auth, msg] = h.handleInbound.mock.calls[0] as [{ id: string; client_id: string }, { kind: string }, { token: string; account: string }, { externalId: string; kind: string }];
    expect(ch).toMatchObject({ id: "c1", client_id: "cli-c1" });
    expect(adapter.kind).toBe("instagram");
    expect(auth).toEqual({ token: "token-c1", account: "111" });
    expect(msg).toMatchObject({ externalId: "mid.111.0", kind: "texto" });
  });
  it("assinatura inválida, ausente ou feita com uma chave desconhecida: 401, sem consultar credencial nem tratar nada", async () => {
    channel("c1", "111");
    expect((await post(body("111"), "outra-chave")).status).toBe(401);
    expect((await post(body("111"), false)).status).toBe(401);
    expect(h.secretQueries).toBe(0);
    expect(h.handleInbound).not.toHaveBeenCalled();
  });
  it("a Meta pode assinar com o App Secret do app principal (META_APP_SECRET) ou com o do Instagram: os dois valem, qualquer outro não", async () => {
    channel("c1", "111"); process.env.META_APP_SECRET = "meta-app-secret-teste";
    expect((await post(body("111"), "meta-app-secret-teste")).status).toBe(200);
    expect((await post(body("111"), "ig-app-secret-teste")).status).toBe(200);
    expect((await post(body("111"), "terceiro")).status).toBe(401);
    expect(h.handleInbound).toHaveBeenCalledTimes(2);
  });
  it("sem nenhum segredo de app no servidor: 503", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const raw = body("111"); delete process.env.INSTAGRAM_APP_SECRET; delete process.env.META_APP_SECRET;
    expect((await POST(new Request("https://naya.test/x", { method: "POST", body: raw }))).status).toBe(503);
  });
  it("JSON inválido com assinatura válida: 400", async () => {
    expect((await post("{não é json")).status).toBe(400);
  });
  it("ISOLAMENTO: cada conta cai só na sua empresa, com o token da própria empresa", async () => {
    channel("A", "111"); channel("B", "222");
    await post(body("111", "222"));
    const seen = h.handleInbound.mock.calls.map((c) => ({ client: (c[0] as { client_id: string }).client_id, token: (c[2] as { token: string }).token, mid: (c[3] as { externalId: string }).externalId }));
    expect(seen).toEqual([
      { client: "cli-A", token: "token-A", mid: "mid.111.0" },
      { client: "cli-B", token: "token-B", mid: "mid.222.1" },
    ]);
  });
  it("conta desconhecida, canal inativo/desconectado ou de outro tipo: nada é tratado", async () => {
    channel("c1", "111", { active: false }); channel("c2", "222", { status: "desconectado" }); channel("c3", "333", { kind: "whatsapp" });
    expect((await post(body("111", "222", "333", "999"))).status).toBe(200);
    expect(h.handleInbound).not.toHaveBeenCalled();
  });
  it("nenhum aviso some sem registro: 401, aviso sem mensagem e conta sem canal geram log, sem token, texto nem id completo", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect((await post(body("17841400000000111"), "outra-chave-desconhecida")).status).toBe(401);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("401"), expect.objectContaining({ assinatura: "presente" }));
    const vazio = JSON.stringify({ object: "instagram", entry: [{ id: "17841400000000111", messaging: [{ sender: { id: "s" }, recipient: { id: "r" }, timestamp: 1, reaction: { action: "react" } }] }] });
    expect((await post(vazio)).status).toBe(200);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("sem mensagem"), expect.objectContaining({ object: "instagram", entradas: 1, eventos: 1 }));
    const raw = body("17841499999999999"); // conta que não está conectada a nenhuma empresa
    expect((await post(raw)).status).toBe(200);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("sem canal conectado"), { conta: "…9999", mensagens: 1 });
    expect(h.handleInbound).not.toHaveBeenCalled();
    const logged = JSON.stringify([...warn.mock.calls, ...info.mock.calls]);
    expect(logged).not.toContain("17841499999999999");
    expect(logged).not.toContain("ig-app-secret-teste");
  });
  it("mesmo aviso entregue duas vezes: o webhook repassa nas duas e a deduplicação pelo mid fica no núcleo (índice único)", async () => {
    channel("c1", "111");
    const raw = body("111");
    await post(raw); await post(raw);
    expect(h.handleInbound).toHaveBeenCalledTimes(2);
    expect(new Set(h.handleInbound.mock.calls.map((c) => (c[3] as { externalId: string }).externalId)).size).toBe(1);
  });
  it("erro ao tratar uma mensagem não derruba o webhook nem as outras, e o log não traz token nem texto", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    channel("c1", "111");
    h.handleInbound.mockRejectedValueOnce(new Error("falhou feio"));
    expect((await post(body("111"))).status).toBe(200);
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("falha ao processar");
    expect(logged).not.toContain("token-c1");
  });
  it("sem credencial gravada: 200, nada tratado; credencial ilegível: 503 para a Meta repetir, sem vazar segredo no log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.channels.push({ id: "c1", client_id: "cli-c1", kind: "instagram", external_id: "111", status: "conectado", active: true, settings: {} });
    expect((await post(body("111"))).status).toBe(200);
    h.secrets.set("c1", "v1.AAAA.BBBB.CCCC");
    expect((await post(body("111"))).status).toBe(503);
    expect(h.handleInbound).not.toHaveBeenCalled();
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("c1");
    expect(logged).not.toContain("v1.AAAA");
  });
  it("token perto de vencer é renovado antes de tratar; fora do prazo, não", async () => {
    const soon = { token_issued_at: new Date(Date.now() - 45 * 86400000).toISOString(), token_expires_at: new Date(Date.now() + 10 * 86400000).toISOString() };
    channel("c1", "111", { settings: soon });
    await post(body("111"));
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.handleInbound).toHaveBeenCalledTimes(1);
    h.refresh.mockClear(); h.channels = []; channel("c2", "222", { settings: { token_issued_at: new Date().toISOString(), token_expires_at: new Date(Date.now() + 59 * 86400000).toISOString() } });
    await post(body("222"));
    expect(h.refresh).not.toHaveBeenCalled();
  });
});
