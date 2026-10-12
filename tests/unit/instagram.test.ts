// Adaptador do Instagram Direct (API oficial da Meta): entrada, assinatura, envio e erros. Sem rede: fetch simulado.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
vi.mock("server-only", () => ({}));

import { ADAPTERS } from "@/lib/channels/registry";
import {
  classifyInstagramFailure, instagram, instagramAuthorizeUrl, instagramVerifyToken, instagramVerifyTokens, parseInstagram, splitBytes, validInstagramSignature,
} from "@/lib/channels/instagram";
import { tokenRefreshDue } from "@/lib/channels/instagram-token";

const AUTH = { token: "IGAA-token-secreto", account: "1784" };
const event = (m: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ object: "instagram", entry: [{ id: "1784", time: 1, messaging: [{ sender: { id: "9001" }, recipient: { id: "1784" }, timestamp: 1, message: m, ...extra }] }] });

describe("parse: mensagens que chegam", () => {
  it("texto vira Inbound com o mid como id externo e o remetente como destino da resposta", () => {
    const [b] = parseInstagram(event({ mid: "m1", text: "Oi, tem horário?" }));
    expect(b.accountId).toBe("1784");
    expect(b.messages).toEqual([{ externalId: "m1", from: { id: "9001", name: null }, chatId: "9001", kind: "texto", text: "Oi, tem horário?" }]);
  });
  it("imagem, áudio e outros anexos", () => {
    expect(parseInstagram(event({ mid: "m2", attachments: [{ type: "image", payload: { url: "https://x" } }] }))[0].messages[0].kind).toBe("imagem");
    const audio = parseInstagram(event({ mid: "m3", attachments: [{ type: "audio", payload: { url: "https://scontent.cdninstagram.com/a.mp4" } }] }))[0].messages[0];
    expect(audio.kind).toBe("audio");
    expect(audio.media).toMatchObject({ fileId: "m3", ref: "https://scontent.cdninstagram.com/a.mp4" });
    expect(parseInstagram(event({ mid: "m4", attachments: [{ type: "reel", payload: { url: "https://x" } }] }))[0].messages[0].kind).toBe("arquivo");
  });
  it("ignora eco, teste de si mesmo, apagada, vazia, sem mid e a própria conta como remetente", () => {
    for (const m of [{ mid: "e", text: "x", is_echo: true }, { mid: "s", text: "x", is_self: true }, { mid: "d", is_deleted: true }, { mid: "v", text: "  " }, { text: "sem mid" }]) {
      expect(parseInstagram(event(m))).toEqual([]);
    }
    expect(parseInstagram(event({ mid: "p", text: "x" }, { sender: { id: "1784" } }))).toEqual([]);
  });
  it("outro objeto, formato inesperado e lixo não quebram", () => {
    expect(parseInstagram({ object: "page", entry: [] })).toEqual([]);
    expect(parseInstagram(null)).toEqual([]);
    expect(parseInstagram({ object: "instagram", entry: "x" })).toEqual([]);
    expect(parseInstagram({ object: "instagram", entry: [{ messaging: [{}] }] })).toEqual([]);
  });
  it("várias contas no mesmo aviso ficam separadas por entry.id", () => {
    const body = { object: "instagram", entry: [
      { id: "A", messaging: [{ sender: { id: "1" }, message: { mid: "a1", text: "oi" } }] },
      { id: "B", messaging: [{ sender: { id: "2" }, message: { mid: "b1", text: "oi" } }] },
    ] };
    expect(parseInstagram(body).map((b) => [b.accountId, b.messages[0].externalId])).toEqual([["A", "a1"], ["B", "b1"]]);
  });
});

describe("assinatura e senha de verificação", () => {
  const raw = JSON.stringify(event({ mid: "m1", text: "oi" }));
  const sig = (secret: string, body = raw) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  it("assinatura válida passa; corpo alterado, chave errada, vazia ou ausente não", () => {
    expect(validInstagramSignature(raw, sig("s3gredo"), "s3gredo")).toBe(true);
    expect(validInstagramSignature(raw + " ", sig("s3gredo"), "s3gredo")).toBe(false);
    expect(validInstagramSignature(raw, sig("outra"), "s3gredo")).toBe(false);
    expect(validInstagramSignature(raw, "sha256=", "s3gredo")).toBe(false);
    expect(validInstagramSignature(raw, null, "s3gredo")).toBe(false);
  });
  it("a senha do Instagram é diferente da do WhatsApp e muda com a chave", () => {
    const saved = [process.env.NAYA_SECRET, process.env.NAYA_LINK_SECRET];
    delete process.env.NAYA_LINK_SECRET; process.env.NAYA_SECRET = "chave-1";
    const a = instagramVerifyToken();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(instagramVerifyTokens()).toContain(a);
    process.env.NAYA_SECRET = "chave-2";
    expect(instagramVerifyToken()).not.toBe(a);
    delete process.env.NAYA_SECRET;
    expect(instagramVerifyToken()).toBeNull();
    [process.env.NAYA_SECRET, process.env.NAYA_LINK_SECRET] = saved as [string, string];
    if (saved[0] === undefined) delete process.env.NAYA_SECRET;
    if (saved[1] === undefined) delete process.env.NAYA_LINK_SECRET;
  });
});

describe("splitBytes: limite de 1000 bytes da Meta", () => {
  it("texto curto fica inteiro; longo é partido sem passar de 1000 bytes e sem perder conteúdo", () => {
    expect(splitBytes("oi")).toEqual(["oi"]);
    const long = "á".repeat(400) + " " + "ç".repeat(400) + " " + "😀".repeat(200);
    const parts = splitBytes(long);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(Buffer.byteLength(p, "utf8")).toBeLessThanOrEqual(1000);
    expect(parts.join("").replace(/\s/g, "")).toBe(long.replace(/\s/g, ""));
    expect(parts.join("")).not.toContain("�");
  });
});

describe("classifyInstagramFailure", () => {
  it("janela pelo código/subcódigo; 429 e 5xx temporários; resto definitivo", () => {
    expect(classifyInstagramFailure(400, 10, 2534022)).toBe("window");
    expect(classifyInstagramFailure(400, 10, 1)).toBeUndefined();
    expect(classifyInstagramFailure(429, 4)).toBe("transient");
    expect(classifyInstagramFailure(503, null)).toBe("transient");
    expect(classifyInstagramFailure(400, 190)).toBeUndefined();
  });
});

describe("send / typing / download (fetch simulado)", () => {
  const calls: { url: string; init: RequestInit }[] = [];
  let responder: (url: string) => Response;
  beforeEach(() => {
    calls.length = 0;
    responder = () => Response.json({ recipient_id: "9001", message_id: "mid.out1" });
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init: RequestInit = {}) => { calls.push({ url: String(url), init }); return responder(String(url)); }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("texto: POST em /me/messages com o token no cabeçalho (nunca na URL) e o destinatário", async () => {
    const r = await instagram.send(AUTH, "9001", { text: "Olá!" });
    expect(r).toEqual({ ok: true, externalId: "mid.out1" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://graph.instagram.com/v25.0/me/messages");
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe(`Bearer ${AUTH.token}`);
    expect(calls[0].url).not.toContain(AUTH.token);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ recipient: { id: "9001" }, message: { text: "Olá!" } });
  });
  it("texto longo vai em várias mensagens, cada uma dentro do limite", async () => {
    await instagram.send(AUTH, "9001", { text: ("palavra ".repeat(300)).trim() });
    expect(calls.length).toBeGreaterThan(1);
    for (const c of calls) expect(Buffer.byteLength(JSON.parse(String(c.init.body)).message.text, "utf8")).toBeLessThanOrEqual(1000);
  });
  it("imagem vai como anexo, antes do texto", async () => {
    await instagram.send(AUTH, "9001", { text: "Veja", imageUrl: "https://cdn.naya.test/a.png" });
    expect(JSON.parse(String(calls[0].init.body)).message).toEqual({ attachment: { type: "image", payload: { url: "https://cdn.naya.test/a.png" } } });
    expect(JSON.parse(String(calls[1].init.body)).message).toEqual({ text: "Veja" });
  });
  it("fora da janela: reason window e nenhuma segunda tentativa", async () => {
    responder = () => Response.json({ error: { message: "This message is sent outside of allowed window.", code: 10, error_subcode: 2534022 } }, { status: 400 });
    const r = await instagram.send(AUTH, "9001", { text: "oi" });
    expect(r).toMatchObject({ ok: false, reason: "window" });
    expect(calls).toHaveLength(1);
  });
  it("429/5xx = transient; sem resposta = uncertain; 4xx = definitivo (sem reason). Erro nunca traz o token", async () => {
    responder = () => Response.json({ error: { message: "slow down", code: 4 } }, { status: 429 });
    expect(await instagram.send(AUTH, "9001", { text: "oi" })).toMatchObject({ ok: false, reason: "transient" });
    responder = () => Response.json({ error: { message: "bad", code: 100 } }, { status: 400 });
    const bad = await instagram.send(AUTH, "9001", { text: "oi" });
    expect(bad.ok).toBe(false);
    expect("reason" in bad).toBe(false);
    expect(JSON.stringify(bad)).not.toContain(AUTH.token);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("timeout"); }));
    expect(await instagram.send(AUTH, "9001", { text: "oi" })).toMatchObject({ ok: false, reason: "uncertain" });
  });
  it("typing envia typing_on e nunca lança", async () => {
    await instagram.typing(AUTH, "9001");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ recipient: { id: "9001" }, sender_action: "typing_on" });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("x"); }));
    await expect(instagram.typing(AUTH, "9001")).resolves.toBeUndefined();
  });
  it("download só busca mídia dos servidores da Meta, por https", async () => {
    responder = () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mp4" } });
    const ok = await instagram.download!(AUTH, "m3", { fileId: "m3", mime: "audio/mp4", ref: "https://scontent.cdninstagram.com/a.mp4" });
    expect(ok?.mime).toBe("audio/mp4");
    expect(ok?.data.length).toBe(3);
    for (const ref of ["https://evil.example.com/a.mp4", "http://scontent.cdninstagram.com/a.mp4", "https://cdninstagram.com.evil.io/a", "file:///etc/passwd", "lixo", undefined]) {
      calls.length = 0;
      expect(await instagram.download!(AUTH, "m", { fileId: "m", mime: "audio/mp4", ref })).toBeNull();
      expect(calls).toHaveLength(0);
    }
  });
});

describe("conexão e registro", () => {
  it("URL de login pede só as duas permissões de mensagens, sem login do Facebook", () => {
    const u = new URL(instagramAuthorizeUrl({ appId: "123", appSecret: "s", redirectUri: "https://naya.test/api/instagram/callback" }, "estado"));
    expect(u.searchParams.get("scope")).toBe("instagram_business_basic,instagram_business_manage_messages");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("state")).toBe("estado");
    expect(u.toString()).not.toContain("client_secret");
  });
  it("renovação do token só perto do vencimento e depois de 24 h", () => {
    const now = Date.parse("2026-10-11T12:00:00Z"), day = 86400000;
    const s = (issuedDaysAgo: number, expiresInDays: number) => ({ token_issued_at: new Date(now - issuedDaysAgo * day).toISOString(), token_expires_at: new Date(now + expiresInDays * day).toISOString() });
    expect(tokenRefreshDue(s(40, 20 - 1), now)).toBe(true);
    expect(tokenRefreshDue(s(10, 50), now)).toBe(false);
    expect(tokenRefreshDue(s(0.2, 5), now)).toBe(false); // menos de 24 h de vida
    expect(tokenRefreshDue({}, now)).toBe(false);
    expect(tokenRefreshDue(null, now)).toBe(false);
  });
  it("registro: Instagram entra e os adaptadores existentes seguem intactos", () => {
    expect(Object.keys(ADAPTERS).sort()).toEqual(["instagram", "whatsapp", "whatsapp_gateway"]);
    expect(ADAPTERS.instagram).toBe(instagram);
    expect(ADAPTERS.whatsapp.kind).toBe("whatsapp");
    expect(ADAPTERS.whatsapp_gateway.kind).toBe("whatsapp_gateway");
    expect(instagram.capabilities).toMatchObject({ audio: false, buttons: false });
  });
});
