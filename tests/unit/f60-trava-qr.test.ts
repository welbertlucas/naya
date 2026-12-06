// F60 (decisão do dono, 06/12/2026): campanhas e Radar pelo WhatsApp por QR têm ritmo (até 5 por número a cada rodada) e limite por dia
// em cada número (reserve_bulk_send no banco). Passou do limite: volta para a fila e sai no dia seguinte. O número oficial não muda.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Patch = Record<string, unknown>;
let kind = "whatsapp_gateway";
let channelId: string | null = "ch-qr";
let tasks: { id: string; client_id: string; contact_id: string; message: string; media_url: null }[] = [];
let reserveReply: (task: string) => { data: unknown; error: { message: string } | null } = () => ({ data: null, error: null });
const reserveCalls: Record<string, unknown>[] = [];
const taskUpdates: { id: string; patch: Patch }[] = [];
const slotDeletes: string[] = [];
let deliverResult: unknown = { ok: true, externalId: "x" };
let delivered = 0;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const read = (data: unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data, error: null });
      c.update = () => ({ eq: async () => ({ data: null, error: null }) });
      return c;
    };
    const list = () => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gte", "lte"]) c[m] = () => c;
      c.then = (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
      return c;
    };
    return {
      from: (table: string) => {
        if (table === "business_hours" || table === "business_exceptions") return list();
        if (table === "contacts") return read({ opted_out_at: null });
        if (table === "clients") return read({ timezone: "America/Sao_Paulo" });
        if (table === "client_settings") return read({ quiet_start: "21:00", quiet_end: "08:00", booking_days: [1, 2, 3, 4, 5, 6], booking_open: "09:00", booking_close: "18:00" });
        if (table === "conversations") return read({ id: "conv-1", channel_id: channelId, channels: { kind, status: "conectado" } });
        if (table === "crm_tasks") return { update: (patch: Patch) => ({ eq: async (_c: string, id: string) => { taskUpdates.push({ id, patch }); return { error: null }; } }) };
        if (table === "bulk_send_slots") {
          const c: Record<string, unknown> = {};
          c.delete = () => c;
          c.eq = (col: string, v: string) => { if (col === "crm_task_id") slotDeletes.push(v); return c; };
          return c;
        }
        return read(null);
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === "claim_crm_tasks") return { data: tasks, error: null };
        if (fn === "reserve_bulk_send") { reserveCalls.push(args); return reserveReply(String(args.p_task)); }
        return { data: null, error: null };
      },
    };
  },
}));
vi.mock("@/lib/core", () => ({ deliverToChannel: async () => { delivered++; return deliverResult; } }));

const { processDueMensagemIa } = await import("@/lib/mensagem-ia");
const { campaignDays, qrCampaignNotice, isBulkGuarded, BULK_PER_RUN, BULK_DAILY_DEFAULT } = await import("@/lib/bulk-send-rules");

const make = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, client_id: "empresa-1", contact_id: `c${i + 1}`, message: "Oi", media_url: null }));

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00")); // quinta, dentro do horário
  kind = "whatsapp_gateway"; channelId = "ch-qr"; tasks = make(1);
  reserveReply = () => ({ data: null, error: null });
  reserveCalls.length = 0; taskUpdates.length = 0; slotDeletes.length = 0; delivered = 0; deliverResult = { ok: true, externalId: "x" };
});
afterEach(() => vi.useRealTimers());

describe("F60: ritmo no WhatsApp por QR", () => {
  it("manda no máximo 5 por número numa rodada; o resto volta para a fila sem virar falha", async () => {
    tasks = make(7);
    const r = await processDueMensagemIa();
    expect(r).toMatchObject({ processed: 7, sent: 5, postponed: 2, failed: 0 });
    expect(delivered).toBe(BULK_PER_RUN);
    const back = taskUpdates.filter((u) => u.patch.status === "fila");
    expect(back.map((u) => u.id)).toEqual(["t6", "t7"]);
    expect(back[0].patch).toEqual({ status: "fila", claimed_at: null });
    expect(reserveCalls).toHaveLength(5); // quem passou do ritmo nem gasta vaga do dia
  });
});

describe("F60: limite por dia em cada número", () => {
  it("sem vaga no dia: volta para a fila e sai no dia seguinte, dentro do horário permitido", async () => {
    reserveReply = () => ({ data: "2026-10-02T03:00:00+00:00", error: null }); // meia-noite de sexta em São Paulo
    const r = await processDueMensagemIa();
    expect(r).toMatchObject({ sent: 0, postponed: 1, failed: 0 });
    expect(delivered).toBe(0);
    const u = taskUpdates[0].patch;
    expect(u).toMatchObject({ status: "fila", claimed_at: null });
    // meia-noite cai no silêncio (21h-8h) e antes das 9h: só sai às 9h de sexta (horário de funcionamento)
    expect(new Date(String(u.send_after)).toISOString()).toBe(new Date("2026-10-02T09:00:00-03:00").toISOString());
  });

  it("reserva com a empresa, o número e a tarefa vindos do servidor", async () => {
    await processDueMensagemIa();
    expect(reserveCalls).toEqual([{ p_client: "empresa-1", p_channel: "ch-qr", p_task: "t1" }]);
  });

  it("envio que não sai devolve a vaga do dia", async () => {
    deliverResult = { ok: false, error: "Modo teste: sem destino de teste" };
    const r = await processDueMensagemIa();
    expect(r).toMatchObject({ failed: 1 });
    expect(slotDeletes).toEqual(["t1"]);
  });

  it("canal desconectado (sem envio) também devolve a vaga", async () => {
    deliverResult = null;
    await processDueMensagemIa();
    expect(slotDeletes).toEqual(["t1"]);
  });

  it("erro ao reservar: não manda e devolve para a fila (nunca manda sem conta)", async () => {
    reserveReply = () => ({ data: null, error: { message: "timeout" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await processDueMensagemIa();
    expect(r).toMatchObject({ sent: 0, postponed: 1, failed: 0 });
    expect(delivered).toBe(0);
  });

  it("fora do horário: adia antes de gastar vaga", async () => {
    vi.setSystemTime(new Date("2026-10-01T22:00:00-03:00"));
    await processDueMensagemIa();
    expect(reserveCalls).toHaveLength(0);
  });
});

describe("F60: o que não muda", () => {
  it.each(["whatsapp", "instagram"])("número %s: sem ritmo nem limite (20 por rodada, sem reserva)", async (k) => {
    kind = k; tasks = make(12);
    const r = await processDueMensagemIa();
    expect(r).toMatchObject({ sent: 12, postponed: 0 });
    expect(reserveCalls).toHaveLength(0);
  });
  it("só o WhatsApp por QR tem a trava", () => {
    expect(isBulkGuarded("whatsapp_gateway")).toBe(true);
    expect(isBulkGuarded("whatsapp")).toBe(false);
    expect(isBulkGuarded(undefined)).toBe(false);
  });
});

describe("F60: aviso da campanha", () => {
  it("conta os dias pelo limite", () => {
    expect(BULK_DAILY_DEFAULT).toBe(150);
    expect(campaignDays(383, 150)).toBe(3);
    expect(campaignDays(150, 150)).toBe(1);
    expect(campaignDays(0, 150)).toBe(0);
  });
  it("texto em português simples", () => {
    expect(qrCampaignNotice(0, 150)).toBeNull();
    expect(qrCampaignNotice(383, 150)).toMatch(/383 contatos saem pelo WhatsApp por QR .*150 por dia.*cerca de 3 dias/);
    expect(qrCampaignNotice(40, 150)).not.toMatch(/dias para terminar/);
    expect(qrCampaignNotice(10, 0)).toMatch(/pausado/);
  });
});
