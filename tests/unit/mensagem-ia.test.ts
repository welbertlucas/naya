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
// Respostas do claim, em ordem (a última se repete). Sem isto, devolve cfg.tasks sem erro.
let claimReplies: { data: unknown; error: { message: string } | null }[] | null = null;
let claimCalls = 0;
// Horários por dia e feriados da empresa (tabelas business_hours / business_exceptions); vazios = horário único.
let weekly: unknown[] = [];
let exceptions: unknown[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const readChain = (data: unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data, error: null });
      c.update = () => ({ eq: async () => ({ data: null, error: null }) }); // ex.: conversations.last_message_at
      c.delete = () => c; // F60: devolver a vaga do dia (bulk_send_slots)
      return c;
    };
    const listChain = (data: unknown[]) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gte", "lte"]) c[m] = () => c;
      c.then = (resolve: (v: unknown) => unknown) => resolve({ data, error: null });
      return c;
    };
    return {
      from: (table: string) => {
        if (table === "business_hours") return listChain(weekly);
        if (table === "business_exceptions") return listChain(exceptions);
        if (table === "contacts") return readChain(cfg.contact);
        if (table === "clients") return readChain(cfg.client);
        if (table === "client_settings") return readChain(cfg.settings);
        if (table === "conversations") return readChain(cfg.conversation);
        if (table === "crm_tasks") {
          return { update: (patch: Record<string, unknown>) => { updates.push({ patch }); return { eq: async () => ({ data: null, error: null }) }; } };
        }
        return readChain(null);
      },
      rpc: async () => {
        claimCalls++;
        return claimReplies ? claimReplies[Math.min(claimCalls, claimReplies.length) - 1] : { data: cfg.tasks, error: null };
      },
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

  it("feriado cadastrado hoje: adia a mensagem da IA, mesmo num dia e hora de funcionamento normais", async () => {
    cfg = base(); updates.length = 0; weekly = []; exceptions = [{ day: "2026-10-01", kind: "fechado", label: "Recesso", open_time: null, close_time: null, book_from: null, book_until: null }];
    const r = await processDueMensagemIa(); // quinta 14:00 (beforeEach)
    exceptions = [];
    expect(r.postponed).toBe(1);
    expect(r.sent).toBe(0);
    expect(updates[0].patch).toMatchObject({ status: "fila", claimed_at: null });
    expect(new Date(updates[0].patch.send_after as string).getTime()).toBeGreaterThan(new Date("2026-10-01T23:59:00-03:00").getTime());
  });

  it("sábado com horário próprio: depois do fechamento do sábado, adia; dentro dele, envia", async () => {
    const row = (weekday: number, over: Record<string, unknown> = {}) => ({ weekday, is_open: true, open_time: "09:00:00", close_time: "18:00:00", book_from: null, book_until: null, ...over });
    weekly = [1, 2, 3, 4, 5].map((d) => row(d)).concat([row(6, { open_time: "08:00:00", close_time: "13:00:00" }), row(0, { is_open: false })]);
    cfg = base(); deliverResult = { ok: true, externalId: "x" };
    vi.setSystemTime(new Date("2026-10-03T10:00:00-03:00"));
    updates.length = 0;
    expect((await processDueMensagemIa()).sent).toBe(1);
    vi.setSystemTime(new Date("2026-10-03T14:00:00-03:00"));
    updates.length = 0;
    const r = await processDueMensagemIa();
    weekly = [];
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

describe("claim_crm_tasks com 401 transitório (JWT no futuro)", () => {
  const FUTURE = { message: "JWT issued at Future!" };
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00"));
    cfg = base(); updates.length = 0; claimCalls = 0; claimReplies = null; deliverResult = { ok: true, externalId: "x" };
    vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); claimReplies = null; });

  it("sucesso na primeira: um único claim, sem espera", async () => {
    expect(await processDueMensagemIa()).toMatchObject({ processed: 1, sent: 1 });
    expect(claimCalls).toBe(1);
  });
  it("falha transitória seguida de sucesso: repete UMA vez após ~500 ms e processa a tarefa uma única vez", async () => {
    claimReplies = [{ data: null, error: FUTURE }, { data: [TASK], error: null }];
    const p = processDueMensagemIa();
    await vi.advanceTimersByTimeAsync(499);
    expect(claimCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ processed: 1, sent: 1, canceled: 0, postponed: 0, failed: 0 });
    expect(claimCalls).toBe(2);
    expect(updates.filter((u) => u.patch.status === "enviada")).toHaveLength(1); // sem duplicar nem perder
  });
  it("falha persistente: só uma repetição, depois o erro aparece (não vira lote vazio) e nada é enviado", async () => {
    claimReplies = [{ data: null, error: FUTURE }];
    const p = processDueMensagemIa().catch((e) => e as Error);
    await vi.advanceTimersByTimeAsync(2000);
    const e = await p;
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toMatch(/claim_crm_tasks falhou/);
    expect(claimCalls).toBe(2);
    expect(updates).toHaveLength(0);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("claim_crm_tasks"));
  });
  it("erro permanente (chave inválida, 500): não repete, e também não vira fila vazia", async () => {
    for (const message of ["Invalid API key", "JWT expired", "internal error"]) {
      claimCalls = 0; claimReplies = [{ data: null, error: { message } }];
      await expect(processDueMensagemIa()).rejects.toThrow(/claim_crm_tasks falhou/);
      expect(claimCalls).toBe(1);
    }
  });
  it("o log do erro não traz tokens: só a mensagem curta", async () => {
    claimReplies = [{ data: null, error: { message: "Invalid API key eyJhbGciOi.secreto" + "x".repeat(400) } }];
    await expect(processDueMensagemIa()).rejects.toThrow();
    const logged = String((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]);
    expect(logged.length).toBeLessThan(300);
  });
});
