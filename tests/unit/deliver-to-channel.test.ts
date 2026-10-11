// deliverToChannel: quem ainda não grava a própria linha em "messages" (hoje, só o agendador) pode pedir pra
// gravar com "record" — grava ANTES de mandar, atualiza com o resultado depois, e nunca grava nada quando
// "record" não é passado (comportamento dos chamadores existentes — resposta/áudio da equipe — preservado).
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const inserts: { table: string; row: Record<string, unknown> }[] = [];
const updates: { table: string; id: unknown; patch: Record<string, unknown> }[] = [];
let sendResult: { ok: true; externalId: string | null } | { ok: false; error: string };
// Ajustáveis só pelos testes do ensaio F44 (os valores iniciais são os dos testes antigos).
const DEFAULT_CHANNEL = { id: "canal-1", kind: "telegram", status: "conectado", external_id: null };
let channelRow: Record<string, unknown> = DEFAULT_CHANNEL;
let identity = "tg-contato-1";
let secretEnc: string | null = "segredo-cifrado";
let inboundCount = 0;
let conversationVisible = true; // false: a conversa não pertence à empresa informada (o filtro por client_id não a encontra)
const convFilters: Record<string, unknown> = {};
const sent: { kind: string; to: string; text: string }[] = [];
const inboundFilters: Record<string, unknown> = {};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "conversations") {
        return { select: () => ({ eq: (c1: string, v1: unknown) => { convFilters[c1] = v1; return { eq: (c2: string, v2: unknown) => { convFilters[c2] = v2; return { maybeSingle: async () => ({
          data: conversationVisible ? { contact_id: "contato-1", channels: channelRow } : null, error: null,
        }) }; } }; } }) };
      }
      if (table === "contact_identities") {
        return { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: () => ({
          maybeSingle: async () => ({ data: { external_id: identity }, error: null }),
        }) }) }) }) }) }) };
      }
      if (table === "secrets") return { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: secretEnc ? { value_enc: secretEnc } : null, error: null }) }) }) }) }) };
      if (table === "contacts") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { name: "Ana" }, error: null }) }) }) };
      if (table === "messages") {
        return {
          // contagem de mensagens de entrada (ensaioDirectDelivery): registra os filtros usados
          select: () => { const q = { eq: (c: string, v: unknown) => { inboundFilters[c] = v; return q; }, gte: (c: string, v: unknown) => { inboundFilters[`${c}>=`] = v; return q; }, then: (res: (v: unknown) => unknown) => res({ count: inboundCount }) }; return q; },
          insert: (row: Record<string, unknown>) => {
            inserts.push({ table, row });
            return { select: () => ({ single: async () => ({ data: { id: inserts.length }, error: null }) }) };
          },
          update: (patch: Record<string, unknown>) => ({ eq: async (col: string, id: unknown) => { updates.push({ table, id, patch }); return { data: null, error: null }; } }),
        };
      }
      throw new Error(`tabela inesperada no teste: ${table}`);
    },
  }),
}));
vi.mock("@/lib/secrets", () => ({ decrypt: (v?: string | null) => v ?? null }));
vi.mock("@/lib/channels/registry", () => ({
  ADAPTERS: Object.fromEntries(["telegram", "whatsapp", "whatsapp_gateway"].map((kind) => [kind, {
    kind, capabilities: { maxText: 4000, buttons: false, audio: false },
    send: async (_auth: unknown, to: string, msg: { text: string }) => { sent.push({ kind, to, text: msg.text }); return sendResult; },
    typing: async () => undefined, parse: () => null,
  }])),
}));

const { deliverToChannel } = await import("@/lib/core");

describe("deliverToChannel: registro em messages", () => {
  it("sem 'record' (chamadores existentes): não grava nada em messages, só manda", async () => {
    inserts.length = 0; updates.length = 0; sendResult = { ok: true, externalId: "ext-1" };
    const r = await deliverToChannel("empresa-1", "conversa-1", { text: "Oi" });
    expect(r).toEqual({ ok: true, externalId: "ext-1" });
    expect(inserts).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it("com 'record': grava a mensagem (author, body, payload) ANTES de mandar, e só uma vez", async () => {
    inserts.length = 0; updates.length = 0; sendResult = { ok: true, externalId: "ext-2" };
    await deliverToChannel("empresa-1", "conversa-1", { text: "Confirma seu horário?" }, { author: "sistema", payload: { confirmacao: { appointmentId: "agendamento-1" } } });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].row).toMatchObject({
      client_id: "empresa-1", conversation_id: "conversa-1", channel_id: "canal-1", direction: "out",
      author: "sistema", body: "Confirma seu horário?", payload: { confirmacao: { appointmentId: "agendamento-1" } },
    });
  });

  it("payload tem o contexto suficiente pra reconhecer uma resposta de confirmação depois (readConfirmacaoAsk)", async () => {
    const { readConfirmacaoAsk } = await import("@/lib/confirmacao-chat-rules");
    inserts.length = 0; sendResult = { ok: true, externalId: "ext-3" };
    await deliverToChannel("empresa-1", "conversa-1", { text: "..." }, { author: "sistema", payload: { confirmacao: { appointmentId: "agendamento-9" } } });
    expect(readConfirmacaoAsk(inserts[0].row.payload)).toEqual({ appointmentId: "agendamento-9" });
  });

  it("envio com sucesso: atualiza a mensagem gravada com o external_id do canal", async () => {
    inserts.length = 0; updates.length = 0; sendResult = { ok: true, externalId: "ext-4" };
    await deliverToChannel("empresa-1", "conversa-1", { text: "Oi" }, { author: "sistema" });
    expect(updates).toEqual([{ table: "messages", id: 1, patch: { external_id: "ext-4" } }]);
  });

  it("falha no envio: a mensagem gravada fica marcada como falhou, sem external_id inventado", async () => {
    inserts.length = 0; updates.length = 0; sendResult = { ok: false, error: "número desconectado" };
    const r = await deliverToChannel("empresa-1", "conversa-1", { text: "Oi" }, { author: "sistema" });
    expect(r).toEqual({ ok: false, error: "número desconectado" });
    expect(updates).toEqual([{ table: "messages", id: 1, patch: { delivery_status: "falhou" } }]);
  });

  it("lembrete (sem payload de confirmação): grava mesmo assim, só sem o marcador de resposta pendente", async () => {
    inserts.length = 0; sendResult = { ok: true, externalId: "ext-5" };
    await deliverToChannel("empresa-1", "conversa-1", { text: "Lembrete!" }, { author: "sistema", payload: null });
    expect(inserts[0].row.payload).toBeNull();
  });
});

// Exceção ESTREITA do modo teste (F16) no canal de ensaio F44: o caminho real deliverToChannel → ensaioDirectDelivery.
// O modo teste está ligado (fora de produção) e TEST_MODE_WHATSAPP definido: o normal é desviar para o destino de teste com a etiqueta.
const TEST = "11111111-1111-4111-8111-111111111111";
const ENSAIO_CHANNEL = { id: "canal-gw", kind: "whatsapp_gateway", status: "conectado", external_id: "ensaio-ensaio1", settings: { f44_ensaio: true, f44_instance: "ensaio1" } };
const TEST_DEST = "5511999000000";

function ensaioEnv(over: Record<string, string> = {}) {
  const e = { VERCEL_ENV: "development", F44_ENSAIO: "1", F44_ENSAIO_CLIENT_ID: TEST, F44_ENSAIO_SECRET: "segredo-de-teste-com-mais-de-24-caracteres", TEST_MODE_WHATSAPP: TEST_DEST, ...over };
  for (const [k, v] of Object.entries(e)) vi.stubEnv(k, v);
}
function prepare(channel: Record<string, unknown> = ENSAIO_CHANNEL, inbound = 1) {
  channelRow = channel; identity = "5511900000001"; secretEnc = JSON.stringify({ baseUrl: "http://127.0.0.1:8080", instance: "ensaio1", token: "token-da-instancia-de-teste-0001" });
  inboundCount = inbound; sendResult = { ok: true, externalId: "ext-gw" };
  sent.length = 0;
  for (const k of Object.keys(inboundFilters)) delete inboundFilters[k];
}
afterEach(() => {
  vi.unstubAllEnvs();
  channelRow = DEFAULT_CHANNEL; identity = "tg-contato-1"; secretEnc = "segredo-cifrado"; inboundCount = 0; conversationVisible = true;
  for (const k of Object.keys(convFilters)) delete convFilters[k];
});

describe("deliverToChannel: exceção do ensaio F44 no modo teste", () => {
  it("canal whatsapp_gateway da empresa de teste, F44 ativo e contato que já escreveu: envia direto ao contato, sem desvio nem etiqueta", async () => {
    ensaioEnv(); prepare();
    const r = await deliverToChannel(TEST, "conversa-1", { text: "Olá" });
    expect(r).toEqual({ ok: true, externalId: "ext-gw" });
    expect(sent).toEqual([{ kind: "whatsapp_gateway", to: "5511900000001", text: "Olá" }]);
    expect(inboundFilters).toMatchObject({ client_id: TEST, conversation_id: "conversa-1", channel_id: "canal-gw", direction: "in" });
  });
  it("outro canal (WhatsApp oficial, ou gateway sem a marca de ensaio): continua em modo teste, desviado para o destino de teste", async () => {
    for (const channel of [{ ...ENSAIO_CHANNEL, kind: "whatsapp" }, { ...ENSAIO_CHANNEL, settings: {} }]) {
      ensaioEnv(); prepare(channel);
      await deliverToChannel(TEST, "conversa-1", { text: "Olá" });
      expect(sent).toEqual([{ kind: channel.kind as string, to: TEST_DEST, text: "[teste → Ana] Olá" }]);
      vi.unstubAllEnvs();
    }
  });
  it("outra empresa: continua em modo teste, e nem consulta as mensagens de entrada", async () => {
    ensaioEnv(); prepare();
    await deliverToChannel("empresa-2", "conversa-1", { text: "Olá" });
    expect(sent).toEqual([{ kind: "whatsapp_gateway", to: TEST_DEST, text: "[teste → Ana] Olá" }]);
    expect(inboundFilters).toEqual({});
  });
  it("contato que nunca escreveu naquele canal: continua em modo teste", async () => {
    ensaioEnv(); prepare(ENSAIO_CHANNEL, 0);
    await deliverToChannel(TEST, "conversa-1", { text: "Olá" });
    expect(sent).toEqual([{ kind: "whatsapp_gateway", to: TEST_DEST, text: "[teste → Ana] Olá" }]);
  });
  it("produção (mesmo com todas as variáveis F44): nunca envia direto; sem F44_ENSAIO=1 também não", async () => {
    ensaioEnv({ VERCEL_ENV: "production" }); prepare();
    await deliverToChannel(TEST, "conversa-1", { text: "Olá" });
    expect(sent[0]).toMatchObject({ to: TEST_DEST, text: "[teste → Ana] Olá" });
    vi.unstubAllEnvs();
    ensaioEnv({ F44_ENSAIO: "0" }); prepare();
    await deliverToChannel(TEST, "conversa-1", { text: "Olá" });
    expect(sent[0]).toMatchObject({ to: TEST_DEST, text: "[teste → Ana] Olá" });
    expect(inboundFilters).toEqual({});
  });
});

// Resposta HUMANA pelo painel (reactive, só nos 2 pontos do painel: texto/imagem e áudio): o atendente responde ao contato da conversa a qualquer momento, sem janela de tempo própria.
// O destino sai sempre do servidor (conversa da empresa -> contato -> identidade no canal). Qualquer envio sem `reactive` é proativo e segue o modo teste.
describe("deliverToChannel: resposta humana pelo painel (reactive)", () => {
  const prodEnv = (over: Record<string, string> = {}) => { for (const [k, v] of Object.entries({ VERCEL_ENV: "production", TEST_MODE_EMAIL: "dono@teste.example", ...over })) vi.stubEnv(k, v); };
  const GW = { id: "canal-gw", kind: "whatsapp_gateway", status: "conectado", external_id: "gw-empresa", settings: {} };
  const reactive = { reactive: true };
  it.each([
    ["mensagem do contato há poucos minutos (menos de 24 h)", 1],
    ["mensagem do contato há semanas, ou nunca (mais de 24 h)", 0],
  ])("modo teste LIGADO e sem destino de WhatsApp, %s: o atendente responde ao contato (direto, sem etiqueta)", async (_n, inbound) => {
    prodEnv(); prepare(GW, inbound as number);
    const r = await deliverToChannel("empresa-1", "conversa-1", { text: "Olá, posso ajudar?" }, undefined, reactive);
    expect(r).toEqual({ ok: true, externalId: "ext-gw" });
    expect(sent).toEqual([{ kind: "whatsapp_gateway", to: "5511900000001", text: "Olá, posso ajudar?" }]);
    expect(inboundFilters).toEqual({}); // nenhuma janela de tempo é consultada
  });
  it("com destino de teste configurado, a resposta humana continua indo ao contato, nunca ao telefone de teste", async () => {
    prodEnv({ TEST_MODE_WHATSAPP: TEST_DEST }); prepare(GW, 0);
    await deliverToChannel("empresa-1", "conversa-1", { text: "Oi" }, undefined, reactive);
    expect(sent).toEqual([{ kind: "whatsapp_gateway", to: "5511900000001", text: "Oi" }]);
  });
  it("modo teste DESLIGADO: igual (direto, sem etiqueta)", async () => {
    vi.stubEnv("VERCEL_ENV", "production"); prepare(GW, 0);
    await deliverToChannel("empresa-1", "conversa-1", { text: "Oi" }, undefined, reactive);
    expect(sent).toEqual([{ kind: "whatsapp_gateway", to: "5511900000001", text: "Oi" }]);
  });
  it("texto com imagem e áudio: os mesmos caminhos (o adaptador recebe a imagem e o áudio, sempre para o contato da conversa)", async () => {
    prodEnv(); prepare(GW, 0);
    await deliverToChannel("empresa-1", "conversa-1", { text: "Veja", imageUrl: "https://naya.test/foto.png" }, undefined, reactive);
    await deliverToChannel("empresa-1", "conversa-1", { text: "", audio: { data: new Uint8Array([1]), mime: "audio/ogg", filename: "a.ogg" } }, undefined, reactive);
    expect(sent.map((x) => x.to)).toEqual(["5511900000001", "5511900000001"]);
    expect(sent[0].text).toBe("Veja");
  });
  it("o destino é do servidor: a conversa é buscada pela empresa informada e pelo id; conversa de outra empresa não é encontrada e nada sai", async () => {
    prodEnv(); prepare(GW, 1);
    await deliverToChannel("empresa-1", "conversa-1", { text: "Oi" }, undefined, reactive);
    expect(convFilters).toMatchObject({ id: "conversa-1", client_id: "empresa-1" });
    sent.length = 0; conversationVisible = false;
    expect(await deliverToChannel("empresa-2", "conversa-1", { text: "Oi" }, undefined, reactive)).toBeNull();
    expect(sent).toHaveLength(0);
  });
  it("não existe argumento de destinatário: a assinatura só aceita empresa, conversa, mensagem, registro e a marca reactive", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("../../src/lib/core.ts", import.meta.url), "utf8");
    const sig = src.slice(src.indexOf("export async function deliverToChannel("), src.indexOf("): Promise<SendResult | null> {"));
    expect(sig).toMatch(/clientId: string, conversationId: string, msg: Outbound/);
    expect(sig).not.toMatch(/\b(to|recipient|destino|phone|chatId)\s*[:?]/i);
  });
  it("sem `reactive` (máquinas, campanhas, lembretes, NPS, mensagem da IA), mesmo com mensagem recente do contato: segue o modo teste", async () => {
    prodEnv(); prepare(GW, 5);
    const r = await deliverToChannel("empresa-1", "conversa-1", { text: "Lembrete" }, { author: "sistema" });
    expect(r).toMatchObject({ ok: false }); expect(sent).toHaveLength(0);
    vi.unstubAllEnvs(); prodEnv({ TEST_MODE_WHATSAPP: TEST_DEST }); prepare(GW, 5);
    await deliverToChannel("empresa-1", "conversa-1", { text: "Lembrete" }, { author: "sistema" });
    expect(sent).toEqual([{ kind: "whatsapp_gateway", to: TEST_DEST, text: "[teste → Ana] Lembrete" }]);
  });
  it("erro real do canal: se o provedor recusar, o resultado é a falha do canal (não um bloqueio do modo teste)", async () => {
    prodEnv(); prepare(GW, 0); sendResult = { ok: false, error: "Re-engagement message" };
    const r = await deliverToChannel("empresa-1", "conversa-1", { text: "Oi" }, undefined, reactive);
    expect(r).toEqual({ ok: false, error: "Re-engagement message" }); expect(sent).toHaveLength(1);
  });
});
