// F10: a resposta da Naya que não saiu pelo canal não pode sumir em silêncio: a conversa vai para a equipe, uma vez só e sem reenvio automático.
// Banco, adaptador e gateway simulados: nenhum envio real, nenhuma IA.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelAdapter } from "@/lib/channels/adapter";

type Conv = { id: string; client_id: string; status: string; handoff_at: string | null; summary: string | null };
const h = vi.hoisted(() => ({ convs: [] as Conv[] }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const f: ((c: Conv) => boolean)[] = []; let patch: Partial<Conv> = {};
      const q = {
        update: (p: Partial<Conv>) => { patch = p; return q; },
        eq: (c: keyof Conv, v: unknown) => { f.push((r) => r[c] === v); return q; },
        select: () => q,
        then: (res: (v: unknown) => unknown) => { const hit = h.convs.filter((r) => f.every((x) => x(r))); hit.forEach((r) => Object.assign(r, patch)); return res({ data: hit.map((r) => ({ id: r.id })), error: null }); },
      };
      return q;
    },
  }),
}));

import { escalateUndeliveredReply } from "@/lib/core";
import { replyNotDeliveredSummary } from "@/lib/core-rules";
import { needsHandoffAfterSend, sendReply } from "@/lib/reply-send";
import { evolutionDriver } from "@/lib/gateway/evolution";
import { whatsappGateway } from "@/lib/channels/whatsapp-gateway";

const conv = (status = "ia"): Conv => ({ id: "c1", client_id: "e1", status, handoff_at: null, summary: null });
beforeEach(() => { h.convs = [conv()]; });

describe("F10: transferência quando a resposta não sai", () => {
  it("falha definitiva: vai para a equipe com o resumo de 'não entregue'", async () => {
    const s = await escalateUndeliveredReply("e1", "c1");
    expect(s).toBe(replyNotDeliveredSummary());
    expect(h.convs[0]).toMatchObject({ status: "humano", summary: s });
    expect(h.convs[0].handoff_at).toBeTruthy();
  });
  it("falha temporária: sem nova tentativa na hora da conversa, também vai para a equipe", async () => {
    expect(await escalateUndeliveredReply("e1", "c1", "transient")).toBe(replyNotDeliveredSummary("transient"));
    expect(h.convs[0].status).toBe("humano");
  });
  it("envio incerto: resumo próprio, diz que NÃO foi reenviado e pede conferência", async () => {
    const s = await escalateUndeliveredReply("e1", "c1", "uncertain");
    expect(s).toMatch(/Não foi possível confirmar/);
    expect(s).toMatch(/não foi reenviada/);
    expect(s).not.toBe(replyNotDeliveredSummary());
  });
  it("sem duplicar: conversa que já está com a equipe não é tocada de novo", async () => {
    h.convs = [{ ...conv("humano"), summary: "resumo da equipe", handoff_at: "2026-10-10T10:00:00Z" }];
    expect(await escalateUndeliveredReply("e1", "c1")).toBeNull();
    expect(h.convs[0]).toMatchObject({ summary: "resumo da equipe", handoff_at: "2026-10-10T10:00:00Z" });
  });
  it("só mexe na conversa da própria empresa", async () => {
    expect(await escalateUndeliveredReply("outra", "c1")).toBeNull();
    expect(h.convs[0].status).toBe("ia");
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
  it("o adaptador do WhatsApp (gateway) repassa a classificação ao núcleo", async () => {
    const creds = JSON.stringify(A);
    vi.stubGlobal("fetch", resp(503));
    expect(await whatsappGateway.send({ token: creds, account: null }, "5511", { text: "oi" })).toMatchObject({ ok: false, reason: "transient" });
    vi.stubGlobal("fetch", (async () => { throw new Error("x"); }) as unknown as typeof fetch);
    expect(await whatsappGateway.send({ token: creds, account: null }, "5511", { text: "oi" })).toMatchObject({ ok: false, reason: "uncertain" });
    vi.unstubAllGlobals();
  });
});

describe("F10: ligação no núcleo", () => {
  it("reply() de core.ts escala pelo helper e o repasse à equipe preserva o aviso de entrega", () => {
    const src = readFileSync(new URL("../../src/lib/core.ts", import.meta.url), "utf8");
    expect(src).toMatch(/needsHandoffAfterSend\(sent, trace\.answered\)/);
    expect(src).toMatch(/escalateUndeliveredReply\(client\.id, conv!\.id/);
    expect(src).toMatch(/deliveryNote \? `\$\{deliveryNote\} \$\{summary\}`/);
  });
});
