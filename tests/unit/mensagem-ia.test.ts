// Consumidor da fila crm_tasks (kind='mensagem_ia'): processOne (dentro de processDueMensagemIa) não decide o
// que cada origem (campanha, indicação, pesquisa, radar) coloca na fila — só as regras que valem pra qualquer
// mensagem. Mesmo estilo de mock de tests/unit/agendador.test.ts (banco na memória, sem rede nem canal real).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Config = {
  contact: { opted_out_at: string | null } | null;
  client: { timezone: string } | null;
  settings: { quiet_start: string; quiet_end: string; booking_days: number[]; booking_open: string; booking_close: string } | null;
  conversation: { id: string } | null;
  tasks: unknown[];
};
let cfg: Config;
const updates: { patch: Record<string, unknown> }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const readChain = (data: unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data, error: null });
      c.update = () => ({ eq: async () => ({ data: null, error: null }) }); // ex.: conversations.last_message_at
      return c;
    };
    return {
      from: (table: string) => {
        if (table === "contacts") return readChain(cfg.contact);
        if (table === "clients") return readChain(cfg.client);
        if (table === "client_settings") return readChain(cfg.settings);
        if (table === "conversations") return readChain(cfg.conversation);
        if (table === "crm_tasks") {
          return { update: (patch: Record<string, unknown>) => { updates.push({ patch }); return { eq: async () => ({ data: null, error: null }) }; } };
        }
        return readChain(null);
      },
      rpc: async () => ({ data: cfg.tasks, error: null }),
    };
  },
}));

let deliverResult: unknown;
let throwOnce = false;
vi.mock("@/lib/core", () => ({
  deliverToChannel: async () => {
    if (throwOnce) { throwOnce = false; throw new Error("falha inesperada, não um {ok:false} tratado"); }
    return deliverResult;
  },
}));

const { processDueMensagemIa } = await import("@/lib/mensagem-ia");

const TASK = { id: "task-1", client_id: "empresa-1", contact_id: "contato-1", message: "Oi! Sentimos sua falta 💜", media_url: null };
const base = (): Config => ({
  contact: { opted_out_at: null },
  client: { timezone: "America/Sao_Paulo" },
  settings: { quiet_start: "21:00", quiet_end: "08:00", booking_days: [1, 2, 3, 4, 5, 6], booking_open: "09:00", booking_close: "18:00" },
  conversation: { id: "conv-1" },
  tasks: [TASK],
});

describe("Consumidor da fila mensagem_ia: processDueMensagemIa", () => {
  // Congela "agora" numa quinta-feira de tarde (dentro do horário comercial, fora do silêncio 21h-8h) — mesmo
  // instante já usado em tests/unit/agendador.test.ts, pra não ficar refém da hora real de quando a suíte roda.
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00")); });
  afterEach(() => vi.useRealTimers());

  it("envia a mensagem pela conversa existente do contato e marca enviada", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: true, externalId: "wamid.1" };
    const r = await processDueMensagemIa();
    expect(r).toEqual({ processed: 1, sent: 1, canceled: 0, postponed: 0, failed: 0 });
    expect(updates).toEqual([{ patch: { status: "enviada", done_at: expect.any(String), done_by_name: "IA" } }]);
  });

  it("contato que pediu para sair: cancela (revalida na hora do envio, não confia na checagem de quando a tarefa foi criada)", async () => {
    cfg = base(); cfg.contact = { opted_out_at: "2026-09-30T00:00:00Z" }; updates.length = 0;
    const r = await processDueMensagemIa();
    expect(r).toEqual({ processed: 1, sent: 0, canceled: 1, postponed: 0, failed: 0 });
    expect(updates[0].patch).toMatchObject({ status: "cancelada" });
    expect(updates[0].patch.last_error).toMatch(/receber/);
  });

  it("contato sem nenhuma conversa: falha (não cria conversa nova nesta implementação)", async () => {
    cfg = base(); cfg.conversation = null; updates.length = 0;
    const r = await processDueMensagemIa();
    expect(r).toEqual({ processed: 1, sent: 0, canceled: 0, postponed: 0, failed: 1 });
    expect(updates[0].patch).toMatchObject({ status: "falhou" });
    expect(updates[0].patch.last_error).toMatch(/conversa/);
  });

  it("horário silencioso: adia (send_after), não conta como enviada nem falhou, sai de 'processando'", async () => {
    cfg = base(); updates.length = 0;
    vi.setSystemTime(new Date("2026-10-01T22:00:00-03:00")); // dentro do silêncio (21h-8h)
    const r = await processDueMensagemIa();
    expect(r).toEqual({ processed: 1, sent: 0, canceled: 0, postponed: 1, failed: 0 });
    expect(updates[0].patch).toMatchObject({ status: "fila", claimed_at: null });
    expect(typeof updates[0].patch.send_after).toBe("string");
  });

  it("fora do horário de funcionamento (domingo, mesmo de dia): também adia", async () => {
    cfg = base(); updates.length = 0;
    vi.setSystemTime(new Date("2026-10-04T14:00:00-03:00")); // domingo — fora de booking_days [1..6]
    const r = await processDueMensagemIa();
    expect(r.postponed).toBe(1);
  });

  it("canal recusou o envio: falha e registra o motivo real, não mascara", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: false, error: "número desconectado" };
    const r = await processDueMensagemIa();
    expect(r.failed).toBe(1);
    expect(updates[0].patch.last_error).toBe("número desconectado");
  });

  it("canal sem adaptador/identidade (deliverToChannel devolve null): falha com motivo claro", async () => {
    cfg = base(); updates.length = 0; deliverResult = null;
    const r = await processDueMensagemIa();
    expect(r.failed).toBe(1);
    expect(updates[0].patch.last_error).toMatch(/canal|identidade/i);
  });

  it("exceção não tratada numa tarefa não derruba o lote: só aquela vira falhou, as outras seguem normalmente", async () => {
    cfg = base();
    cfg.tasks = [TASK, { ...TASK, id: "task-2", contact_id: "contato-2" }];
    updates.length = 0;
    deliverResult = { ok: true, externalId: "x" };
    throwOnce = true; // só a primeira chamada de deliverToChannel lança
    const r = await processDueMensagemIa();
    expect(r).toEqual({ processed: 2, sent: 1, canceled: 0, postponed: 0, failed: 1 });
    expect(updates.find((u) => u.patch.status === "falhou")?.patch.last_error).toMatch(/inesperada/);
  });

  it("lote vazio: não processa nada, não erra", async () => {
    cfg = base(); cfg.tasks = []; updates.length = 0;
    const r = await processDueMensagemIa();
    expect(r).toEqual({ processed: 0, sent: 0, canceled: 0, postponed: 0, failed: 0 });
    expect(updates).toHaveLength(0);
  });
});
