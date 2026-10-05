// deliverToChannel: quem ainda não grava a própria linha em "messages" (hoje, só o agendador) pode pedir pra
// gravar com "record" — grava ANTES de mandar, atualiza com o resultado depois, e nunca grava nada quando
// "record" não é passado (comportamento dos chamadores existentes — resposta/áudio da equipe — preservado).
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const inserts: { table: string; row: Record<string, unknown> }[] = [];
const updates: { table: string; id: unknown; patch: Record<string, unknown> }[] = [];
let sendResult: { ok: true; externalId: string | null } | { ok: false; error: string };

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "conversations") {
        return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({
          data: { contact_id: "contato-1", channels: { id: "canal-1", kind: "telegram", status: "conectado", external_id: null } }, error: null,
        }) }) }) }) };
      }
      if (table === "contact_identities") {
        return { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: () => ({
          maybeSingle: async () => ({ data: { external_id: "tg-contato-1" }, error: null }),
        }) }) }) }) }) }) };
      }
      if (table === "secrets") return { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { value_enc: "segredo-cifrado" }, error: null }) }) }) }) }) };
      if (table === "messages") {
        return {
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
  ADAPTERS: { telegram: { kind: "telegram", capabilities: { maxText: 4000, buttons: false, audio: false }, send: async () => sendResult, typing: async () => undefined, parse: () => null } },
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
