// WhatsApp dentro da Naya: acha a conversa existente ou cria (identidade + conversa) a partir do telefone do cadastro.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Cfg = { contact: Record<string, unknown> | null; existing: { id: string } | null; channel: { id: string } | null; ident: { contact_id: string } | null };
let cfg: Cfg;
const inserts: { table: string; row: Record<string, unknown> }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit", "in", "gte"]) c[m] = () => c;
      c.maybeSingle = async () => ({
        data: table === "contacts" ? cfg.contact : table === "conversations" ? cfg.existing : table === "channels" ? cfg.channel : table === "contact_identities" ? cfg.ident : null, error: null,
      });
      c.insert = (row: Record<string, unknown>) => { inserts.push({ table, row }); return { select: () => ({ single: async () => ({ data: { id: "conv-nova" }, error: null }) }), then: (ok: (v: unknown) => unknown) => ok({ error: null }) }; };
      return c;
    },
  }),
}));

const { openWhatsappConversation } = await import("@/lib/nps-reply-data");

beforeEach(() => {
  inserts.length = 0;
  cfg = { contact: { phone: "(11) 98765-4321", opted_out_at: null }, existing: null, channel: { id: "canal-wa" }, ident: null };
});

describe("openWhatsappConversation", () => {
  it("já existe conversa de WhatsApp do cliente: reaproveita, não cria nada", async () => {
    cfg.existing = { id: "conv-1" };
    expect(await openWhatsappConversation("emp", "contato", "user")).toEqual({ ok: true, conversationId: "conv-1" });
    expect(inserts).toHaveLength(0);
  });
  it("sem conversa: cria a identidade (telefone padronizado) e a conversa com a equipe", async () => {
    expect(await openWhatsappConversation("emp", "contato", "user")).toEqual({ ok: true, conversationId: "conv-nova" });
    expect(inserts.find((i) => i.table === "contact_identities")?.row).toMatchObject({ client_id: "emp", contact_id: "contato", channel_kind: "whatsapp", external_id: "5511987654321" });
    expect(inserts.find((i) => i.table === "conversations")?.row).toMatchObject({ client_id: "emp", contact_id: "contato", channel_id: "canal-wa", status: "humano", assignee: "user" });
  });
  it("número já ligado a outro cliente: recusa, sem criar conversa", async () => {
    cfg.ident = { contact_id: "outro" };
    const r = await openWhatsappConversation("emp", "contato", "user");
    expect(r).toMatchObject({ ok: false });
    expect(inserts.filter((i) => i.table === "conversations")).toHaveLength(0);
  });
  it("recusas com motivo: sem cliente, opt-out, telefone inválido, WhatsApp desconectado", async () => {
    expect(await openWhatsappConversation("emp", null, "u")).toMatchObject({ ok: false });
    cfg.contact = { phone: "11987654321", opted_out_at: "2026-01-01" };
    expect(await openWhatsappConversation("emp", "c", "u")).toMatchObject({ ok: false, error: expect.stringMatching(/não receber/) });
    cfg.contact = { phone: "123", opted_out_at: null };
    expect(await openWhatsappConversation("emp", "c", "u")).toMatchObject({ ok: false, error: expect.stringMatching(/telefone/) });
    cfg.contact = { phone: "11987654321", opted_out_at: null }; cfg.channel = null;
    expect(await openWhatsappConversation("emp", "c", "u")).toMatchObject({ ok: false, error: expect.stringMatching(/não está conectado/) });
    expect(inserts).toHaveLength(0);
  });
});
