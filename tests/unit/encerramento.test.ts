// Encerramento automático de conversa: processEncerramentoAviso (step 0, manda mensagem) e processEncerramentoFechar
// (step 1, só muda status). Mesmo estilo de mock de tests/unit/lembrete.test.ts e tests/unit/confirmacao-motor.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Config = {
  active: boolean;
  conversation: { id: string; status: string } | null;
  lastIn: { created_at: string } | null; // última mensagem direction='in' (ao vivo)
  optedOutAt: string | null;
  settings: { quiet_start: string; quiet_end: string; booking_days: number[]; booking_open: string; booking_close: string } | null;
  avisoSentAt: { sent_at: string } | null; // step 0: quando o aviso foi enviado (consultado pelo step 1)
  repliedAfterAviso: { id: string } | null; // mensagem do cliente depois do aviso (consultada pelo step 1)
  closed: { id: string } | null; // resultado do UPDATE atômico em conversations (step 1)
  runs: unknown[];
};
let cfg: Config;
const updates: { table: string; patch: Record<string, unknown> }[] = [];
const inserts: { table: string; row: Record<string, unknown> }[] = [];
let deliverResult: unknown;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const readChain = (data: unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit", "gt"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data, error: null });
      return c;
    };
    return {
      from: (table: string) => {
        if (table === "automations") return readChain({ kind: "encerramento", active: cfg.active, steps: [{ text: "Vou encerrar nosso atendimento por enquanto." }] });
        if (table === "contacts") return readChain({ opted_out_at: cfg.optedOutAt });
        if (table === "clients") return readChain({ timezone: "America/Sao_Paulo" });
        if (table === "client_settings") return readChain(cfg.settings);
        if (table === "conversations") {
          return {
            ...readChain(cfg.conversation),
            update: (patch: Record<string, unknown>) => {
              updates.push({ table, patch });
              return { eq: () => ({ eq: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: cfg.closed, error: null }) }) }) }) }) };
            },
          };
        }
        if (table === "messages") return readChain(cfg.lastIn ?? cfg.repliedAfterAviso);
        if (table === "automation_runs") {
          return {
            ...readChain(cfg.avisoSentAt),
            update: (patch: Record<string, unknown>) => { updates.push({ table, patch }); return { eq: async () => ({ data: null, error: null }) }; },
            insert: (row: Record<string, unknown>) => { inserts.push({ table, row }); return Promise.resolve({ data: null, error: null }); },
          };
        }
        return readChain(null);
      },
      rpc: async () => ({ data: cfg.runs, error: null }),
    };
  },
}));
vi.mock("@/lib/core", () => ({ deliverToChannel: async () => deliverResult }));
vi.mock("@/lib/templates", () => ({
  contactVars: async () => new Map([["contato-1", {}]]),
  renderTemplate: (body: string) => body,
}));

const { processDueAutomations } = await import("@/lib/automations");

const RUN0 = { id: "run-0", client_id: "empresa-1", automation_id: "auto-encerramento", contact_id: "contato-1", appointment_id: null, conversation_id: "conv-1", step: 0, created_at: "2026-10-01T05:00:00Z" };
const RUN1 = { id: "run-1", client_id: "empresa-1", automation_id: "auto-encerramento", contact_id: "contato-1", appointment_id: null, conversation_id: "conv-1", step: 1, created_at: "2026-10-01T05:00:00Z" };

const base = (): Config => ({
  active: true,
  conversation: { id: "conv-1", status: "ia" },
  lastIn: null, // sem mensagem recente: fora da janela de 20min
  optedOutAt: null,
  settings: { quiet_start: "21:00", quiet_end: "08:00", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "06:00", booking_close: "22:00" },
  avisoSentAt: { sent_at: "2026-10-01T13:00:00-03:00" },
  repliedAfterAviso: null,
  closed: { id: "conv-1" },
  runs: [],
});

describe("Encerramento automático — Step 0 (aviso)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00")); });
  afterEach(() => vi.useRealTimers());

  it("vencido, ninguém respondeu, dentro do horário: manda o aviso e cria o Step 1", async () => {
    cfg = base(); cfg.runs = [RUN0]; updates.length = 0; inserts.length = 0; deliverResult = { ok: true, externalId: "x" };
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 1, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 0 });
    const run0Update = updates.find((u) => u.table === "automation_runs" && u.patch.status === "enviado");
    expect(run0Update).toBeTruthy();
    expect(inserts).toHaveLength(1);
    expect(inserts[0].row).toMatchObject({ conversation_id: "conv-1", step: 1, status: "agendado" });
  });

  it("cliente respondeu dentro da janela de 20min (reconferido ao vivo): não manda, não cria Step 1", async () => {
    cfg = base(); cfg.runs = [RUN0]; cfg.lastIn = { created_at: "2026-10-01T13:50:00-03:00" }; // 10min atrás
    updates.length = 0; inserts.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(inserts).toHaveLength(0);
  });

  it("conversa não está mais com a IA (ex.: equipe assumiu): não manda", async () => {
    cfg = base(); cfg.runs = [RUN0]; cfg.conversation = { id: "conv-1", status: "humano" }; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
  });

  it("fora do horário comercial: adia, nunca pula (decisão explícita)", async () => {
    cfg = base(); cfg.runs = [RUN0]; cfg.settings!.booking_open = "09:00"; cfg.settings!.booking_close = "18:00"; updates.length = 0;
    vi.setSystemTime(new Date("2026-10-01T05:00:00-03:00")); // antes de abrir
    const r = await processDueAutomations();
    expect(r.postponed).toBe(1);
    const postponed = updates.find((u) => u.patch.status === "agendado");
    expect(postponed).toBeTruthy();
  });

  it("dentro do horário silencioso: adia mesmo com horário comercial aberto o dia todo", async () => {
    cfg = base(); cfg.runs = [RUN0]; cfg.settings!.booking_open = "00:00"; cfg.settings!.booking_close = "23:59"; updates.length = 0;
    vi.setSystemTime(new Date("2026-10-01T22:00:00-03:00"));
    const r = await processDueAutomations();
    expect(r.postponed).toBe(1);
  });

  it("automação desligada: não manda", async () => {
    cfg = base(); cfg.runs = [RUN0]; cfg.active = false; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates[0].patch.reason).toMatch(/desligada/);
  });

  it("opt-out: não manda", async () => {
    cfg = base(); cfg.runs = [RUN0]; cfg.optedOutAt = "2026-09-01T00:00:00Z"; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
  });

  it("falha de entrega: registrada com o motivo real, sem criar o Step 1", async () => {
    cfg = base(); cfg.runs = [RUN0]; updates.length = 0; inserts.length = 0; deliverResult = { ok: false, error: "número desconectado" };
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(inserts).toHaveLength(0);
  });

  it("tarefa sem conversation_id: falha sem derrubar o motor", async () => {
    cfg = base(); cfg.runs = [{ ...RUN0, conversation_id: null }]; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(updates[0].patch.reason).toMatch(/conversa/);
  });
});

describe("Encerramento automático — Step 1 (fechar)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00")); });
  afterEach(() => vi.useRealTimers());

  it("ninguém respondeu depois do aviso, conversa ainda com a IA: fecha", async () => {
    cfg = base(); cfg.runs = [RUN1]; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.done).toBe(1);
    const closeUpdate = updates.find((u) => u.table === "conversations");
    expect(closeUpdate?.patch).toEqual({ status: "encerrada", close_reason: null, closed_by_name: "Naya" });
    const runUpdate = updates.find((u) => u.table === "automation_runs");
    expect(runUpdate?.patch.status).toBe("concluido");
  });

  it("cliente respondeu depois do aviso: não fecha", async () => {
    cfg = base(); cfg.runs = [RUN1]; cfg.repliedAfterAviso = { id: "msg-99" }; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates.find((u) => u.table === "conversations")).toBeUndefined();
  });

  it("conversa não está mais com a IA (mudou pra humano nesse meio-tempo): não fecha", async () => {
    cfg = base(); cfg.runs = [RUN1]; cfg.closed = null; updates.length = 0; // o UPDATE atômico não encontra linha com status='ia'
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
  });

  it("automação desligada: não fecha", async () => {
    cfg = base(); cfg.runs = [RUN1]; cfg.active = false; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates[0].patch.reason).toMatch(/desligada/);
  });

  it("processamento duplicado (reivindicação recuperada): idempotente, não fecha duas vezes nem quebra", async () => {
    cfg = base(); cfg.runs = [RUN1]; updates.length = 0;
    const first = await processDueAutomations();
    expect(first.done).toBe(1);
    // Simula reprocessamento: a conversa já está 'encerrada' agora, então o UPDATE atômico não acha mais status='ia'.
    cfg.closed = null;
    const second = await processDueAutomations();
    expect(second.skipped).toBe(1);
  });
});
