// F44, envio de texto pelo gateway: o caminho REAL deliverToChannel → adaptador whatsapp_gateway → driver da Evolution, só com o fetch simulado
// (sem rede, sem banco, sem IA). Valida o que o ensaio real de 06/10/2026 provou: Naya → GatewayDriver.sendText() → Evolution → WhatsApp.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const TEST = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const TOKEN = "token-da-instancia-de-teste-0001";
const BASE = "http://gateway-privado.local:8080";
const CHAT = "5511900000001";
const TEST_DEST = "5511999000000";
const CREDS = JSON.stringify({ baseUrl: BASE, instance: "ensaio2", token: TOKEN });
const ENSAIO = { id: "canal-gw", kind: "whatsapp_gateway", status: "conectado", external_id: "ensaio-ensaio2", settings: { f44_ensaio: true, f44_instance: "ensaio2" } };

let channel: Record<string, unknown> = ENSAIO;
let conversationOwner = TEST; // empresa dona da conversa: outra empresa não a enxerga
let inbound = 1;
const filters: Record<string, unknown>[] = [];
const inserts: Record<string, unknown>[] = [];
const updates: Record<string, unknown>[] = [];

// Consulta encadeada que lembra os filtros .eq e responde pelo resolvedor da tabela.
const query = (resolve: (f: Record<string, unknown>) => unknown) => {
  const f: Record<string, unknown> = {};
  const q = { eq: (c: string, v: unknown) => { f[c] = v; return q; }, order: () => q, limit: () => q, maybeSingle: async () => ({ data: resolve(f), error: null }), then: (r: (v: unknown) => unknown) => { filters.push(f); return r({ count: inbound }); } };
  return q;
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "conversations") return { select: () => query((f) => { filters.push(f); return f.client_id === conversationOwner ? { contact_id: "contato-1", channels: channel } : null; }) };
      if (table === "contact_identities") return { select: () => query(() => ({ external_id: CHAT })) };
      if (table === "secrets") return { select: () => query(() => ({ value_enc: CREDS })) };
      if (table === "contacts") return { select: () => query(() => ({ name: "Ana" })) };
      if (table === "messages") {
        return {
          select: () => query(() => null),
          insert: (row: Record<string, unknown>) => { inserts.push(row); return { select: () => ({ single: async () => ({ data: { id: 1 }, error: null }) }) }; },
          update: (patch: Record<string, unknown>) => ({ eq: async () => { updates.push(patch); return { data: null, error: null }; } }),
        };
      }
      throw new Error(`tabela inesperada no teste: ${table}`);
    },
  }),
}));
vi.mock("@/lib/secrets", () => ({ decrypt: (v?: string | null) => v ?? null }));

const { deliverToChannel } = await import("@/lib/core");

type Call = { url: string; apikey: string | null; body: Record<string, unknown> };
let calls: Call[] = [];
let evolution: () => Response;

beforeEach(() => {
  channel = ENSAIO; conversationOwner = TEST; inbound = 1;
  filters.length = 0; inserts.length = 0; updates.length = 0; calls = [];
  evolution = () => Response.json({ key: { id: "OUT-REAL-1" } });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, apikey: new Headers(init.headers).get("apikey"), body: JSON.parse(String(init.body)) });
    return evolution();
  });
  for (const [k, v] of Object.entries({ VERCEL_ENV: "development", F44_ENSAIO: "1", F44_ENSAIO_CLIENT_ID: TEST, F44_ENSAIO_SECRET: "segredo-de-teste-com-mais-de-24-caracteres", TEST_MODE_WHATSAPP: TEST_DEST })) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("envio de texto pelo gateway (deliverToChannel → whatsapp_gateway → Evolution)", () => {
  it("canal de ensaio: UM POST /message/sendText/<instância>, com o chatId do contato, o texto sem etiqueta e o token da instância; devolve evolution:<id>", async () => {
    const r = await deliverToChannel(TEST, "conversa-1", { text: "Olá, tudo bem?" });
    expect(r).toEqual({ ok: true, externalId: "evolution:OUT-REAL-1" });
    expect(calls).toEqual([{ url: `${BASE}/message/sendText/ensaio2`, apikey: TOKEN, body: { number: CHAT, text: "Olá, tudo bem?" } }]);
  });

  it("resposta da equipe gravada: a linha sai antes do envio e recebe o external_id evolution:; sem chamada de IA", async () => {
    await deliverToChannel(TEST, "conversa-1", { text: "Oi" }, { author: "equipe" });
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ client_id: TEST, conversation_id: "conversa-1", channel_id: "canal-gw", direction: "out", author: "equipe", body: "Oi" });
    expect(updates).toEqual([{ external_id: "evolution:OUT-REAL-1" }]);
  });

  it("sem a condição de ensaio (sem a marca, produção, F44 desligado ou contato que nunca escreveu): modo teste, vai ao destino de teste com etiqueta, nunca ao contato", async () => {
    const cenarios: { canal?: Record<string, unknown>; env?: Record<string, string>; inbound?: number }[] = [
      { canal: { ...ENSAIO, settings: {} } }, { env: { VERCEL_ENV: "production" } }, { env: { F44_ENSAIO: "0" } }, { inbound: 0 },
    ];
    for (const c of cenarios) {
      calls.length = 0; channel = c.canal ?? ENSAIO; inbound = c.inbound ?? 1;
      for (const [k, v] of Object.entries(c.env ?? {})) vi.stubEnv(k, v);
      await deliverToChannel(TEST, "conversa-1", { text: "Olá" });
      expect(calls.map((x) => x.body)).toEqual([{ number: TEST_DEST, text: "[teste → Ana] Olá" }]);
      vi.stubEnv("VERCEL_ENV", "development"); vi.stubEnv("F44_ENSAIO", "1");
    }
  });

  it("canal com channels.status diferente de conectado NÃO envia (o envio depende de channels.status, não de gateway_instances)", async () => {
    for (const status of ["desconectado", "erro"]) {
      channel = { ...ENSAIO, status };
      expect(await deliverToChannel(TEST, "conversa-1", { text: "Olá" })).toBeNull();
    }
    expect(calls).toHaveLength(0);
    expect(inserts).toHaveLength(0);
  });

  it("isolamento entre empresas: a conversa é buscada pelo client_id da chamada; outra empresa não a enxerga e nada sai", async () => {
    expect(await deliverToChannel(OTHER, "conversa-1", { text: "Olá" })).toBeNull();
    expect(calls).toHaveLength(0);
    expect(filters[0]).toMatchObject({ id: "conversa-1", client_id: OTHER });
    // a empresa dona continua enviando, e a checagem das mensagens de entrada também é filtrada por empresa e canal
    expect((await deliverToChannel(TEST, "conversa-1", { text: "Olá" }))?.ok).toBe(true);
    expect(filters.find((f) => f.direction === "in")).toMatchObject({ client_id: TEST, conversation_id: "conversa-1", channel_id: "canal-gw" });
  });

  it("falha do gateway (HTTP 500) e falha de rede: sem external_id inventado, a linha fica 'falhou' e o erro não leva token, endereço, instância nem texto", async () => {
    const falhas: (() => Response)[] = [() => new Response(`erro interno ${TOKEN} ${BASE}`, { status: 500 }), () => { throw new Error(`ECONNREFUSED ${BASE} ${TOKEN}`); }];
    for (const f of falhas) {
      evolution = f; updates.length = 0;
      const r = await deliverToChannel(TEST, "conversa-1", { text: "segredo do cliente" }, { author: "equipe" });
      expect(r?.ok).toBe(false);
      const dump = JSON.stringify([r, updates]);
      for (const proibido of [TOKEN, BASE, "gateway-privado", "ensaio2", "ECONNREFUSED", "segredo do cliente"]) expect(dump).not.toContain(proibido);
      expect(updates).toEqual([{ delivery_status: "falhou" }]);
    }
  });
});
