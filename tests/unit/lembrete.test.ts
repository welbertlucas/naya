// Lembrete automático: processMessage reconfere o agendamento (marcado/confirmado, na hora) e respeita as duas
// camadas de horário (funcionamento + silêncio) antes de mandar. Mesmo estilo de mock de tests/unit/agendador.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Config = {
  active: boolean;
  appointment: { id: string; starts_at: string } | null;
  optedOutAt: string | null;
  settings: { quiet_start: string; quiet_end: string; booking_days: number[]; booking_open: string; booking_close: string } | null;
  conversation: { id: string } | null;
  replied: { id: string } | null;
  runs: unknown[];
  /** Horários por dia e feriados (tabelas business_hours / business_exceptions); ausentes = horário único. */
  weekly?: unknown[];
  exceptions?: unknown[];
};
let cfg: Config;
const updates: { patch: Record<string, unknown> }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const readChain = (data: unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit", "gt"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data, error: null });
      c.update = () => ({ eq: async () => ({ data: null, error: null }) }); // ex.: conversations.last_message_at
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
        if (table === "business_hours") return listChain(cfg.weekly ?? []);
        if (table === "business_exceptions") return listChain(cfg.exceptions ?? []);
        if (table === "automations") return readChain({ kind: "lembrete", active: cfg.active, steps: [{ text: "Oi {primeiro_nome}, lembrete às {hora} com {profissional} ({servico})" }] });
        if (table === "appointments") return readChain(cfg.appointment);
        if (table === "contacts") return readChain({ opted_out_at: cfg.optedOutAt });
        if (table === "clients") return readChain({ timezone: "America/Sao_Paulo" });
        if (table === "client_settings") return readChain(cfg.settings);
        if (table === "conversations") return readChain(cfg.conversation);
        if (table === "messages") return readChain(cfg.replied);
        if (table === "automation_runs") {
          return { update: (patch: Record<string, unknown>) => { updates.push({ patch }); return { eq: async () => ({ data: null, error: null }) }; } };
        }
        return readChain(null);
      },
      rpc: async () => ({ data: cfg.runs, error: null }),
    };
  },
}));

let deliverResult: unknown;
let delivered = 0;
vi.mock("@/lib/core", () => ({ deliverToChannel: async () => { delivered++; return deliverResult; } }));
vi.mock("@/lib/templates", () => ({
  contactVars: async () => new Map([["contato-1", { primeiro_nome: "Carla", hora: "10:00", servico: "Limpeza de pele", profissional: "Ana" }]]),
  renderTemplate: (body: string, vars: Record<string, string>) => body.replace(/\{([a-z_]+)\}/g, (w, k) => vars[k] ?? w),
}));

const { processDueAutomations } = await import("@/lib/automations");

const RUN = { id: "run-1", client_id: "empresa-1", automation_id: "auto-lembrete", contact_id: "contato-1", appointment_id: "agendamento-1", step: 0, created_at: "2026-10-01T05:00:00Z" };
const base = (): Config => ({
  active: true,
  appointment: { id: "agendamento-1", starts_at: "2026-10-01T16:00:00-03:00" },
  optedOutAt: null,
  settings: { quiet_start: "21:00", quiet_end: "08:00", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "06:00", booking_close: "22:00" },
  conversation: { id: "conv-1" },
  replied: null,
  runs: [RUN],
});

describe("Lembrete automático de agendamento", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00")); }); // dia, dentro do expediente
  afterEach(() => vi.useRealTimers());

  it("vencido, dentro do horário permitido (dia e dentro do expediente): envia", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: true, externalId: "x" };
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 1, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 0 });
    expect(updates.at(-1)!.patch.status).toBe("enviado");
  });

  it("auditoria: o envio grava o id do canal em provider_id (sem conversation_id, que o índice por agendamento não aceita)", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: true, externalId: "evolution:3EB0LEMBRETE" };
    await processDueAutomations();
    expect(updates.at(-1)!.patch).toMatchObject({ status: "enviado", provider_id: "evolution:3EB0LEMBRETE" });
    expect(updates.at(-1)!.patch).not.toHaveProperty("conversation_id");
  });

  it("auditoria: envio que falha fica 'falhou' e não grava provider_id", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: false, error: "gateway recusou" };
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(updates.some((u) => "provider_id" in u.patch || u.patch.status === "enviado")).toBe(false);
    expect(updates.at(-1)!.patch).toMatchObject({ status: "falhou", reason: "gateway recusou" });
  });

  it("fora do horário de funcionamento (antes de abrir): adia pro horário permitido, não envia agora", async () => {
    cfg = base(); updates.length = 0;
    vi.setSystemTime(new Date("2026-10-01T05:00:00-03:00")); // academia abre 06h, silêncio padrão vai até 08h: adia pras 08h
    const r = await processDueAutomations();
    expect(r.postponed).toBe(1);
    expect(updates[0].patch).toMatchObject({ status: "agendado", claimed_at: null });
    expect(new Date(updates[0].patch.due_at as string).toISOString()).toBe(new Date("2026-10-01T08:00:00-03:00").toISOString());
  });

  it("dentro do horário silencioso: adia, mesmo que o horário de funcionamento permitisse", async () => {
    cfg = base(); cfg.settings!.booking_open = "00:00"; cfg.settings!.booking_close = "23:59"; updates.length = 0;
    cfg.appointment!.starts_at = "2026-10-02T10:00:00-03:00"; // agendamento ainda no futuro em relação ao "agora" movido abaixo
    vi.setSystemTime(new Date("2026-10-01T22:00:00-03:00")); // "aberto" o dia todo, mas dentro do silêncio 21h-8h
    const r = await processDueAutomations();
    expect(r.postponed).toBe(1);
  });

  it("conflito funcionamento x silêncio: o silêncio sempre vence", async () => {
    cfg = base(); cfg.settings = { quiet_start: "21:00", quiet_end: "08:00", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "06:00", booking_close: "22:00" };
    cfg.appointment!.starts_at = "2026-10-02T10:00:00-03:00"; // agendamento ainda no futuro em relação ao "agora" movido abaixo
    updates.length = 0;
    vi.setSystemTime(new Date("2026-10-01T21:30:00-03:00")); // dentro do expediente (06-22h) E dentro do silêncio
    const r = await processDueAutomations();
    expect(r.postponed).toBe(1);
    const due = new Date(updates[0].patch.due_at as string);
    expect(due.getTime()).toBeGreaterThanOrEqual(new Date("2026-10-02T08:00:00-03:00").getTime()); // só depois do silêncio acabar
  });

  it("agendamento cancelado (ou inexistente): não envia, mesmo com a tarefa ainda 'agendado'", async () => {
    cfg = base(); cfg.appointment = null; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates[0].patch.reason).toMatch(/não existe mais|marcado.confirmado/);
  });

  it("agendamento já começou (motor atrasado o suficiente): não envia, mesmo com status ainda marcado/confirmado", async () => {
    cfg = base(); cfg.appointment!.starts_at = "2026-10-01T13:00:00-03:00"; updates.length = 0; // 1h ANTES de "agora"
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates[0].patch.reason).toMatch(/já começou ou passou/);
  });

  // 1 hora antes (antes era 2h) e silêncio: o motor só adia para um horário permitido que ainda seja ANTES do início.
  describe("antecedência de 1h e silêncio", () => {
    const wide = (s: Config["settings"]) => ({ ...s!, booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "00:00", booking_close: "23:59" });

    it("agendamento às 9h, silêncio até 8h: o lembrete ideal (8h) já é permitido e é enviado", async () => {
      cfg = base(); cfg.settings = wide(cfg.settings); cfg.appointment!.starts_at = "2026-10-02T09:00:00-03:00"; updates.length = 0; delivered = 0; deliverResult = { ok: true, externalId: "x" };
      vi.setSystemTime(new Date("2026-10-02T08:00:05-03:00"));
      const r = await processDueAutomations();
      expect(r).toEqual({ processed: 1, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 0 });
      expect(delivered).toBe(1);
    });

    it("horário ideal dentro do silêncio e próximo horário permitido ainda antes do início: adia uma vez, sem enviar agora", async () => {
      cfg = base(); cfg.settings = { ...wide(cfg.settings), quiet_end: "09:00" }; cfg.appointment!.starts_at = "2026-10-02T10:00:00-03:00"; updates.length = 0; delivered = 0;
      vi.setSystemTime(new Date("2026-10-02T08:50:00-03:00"));
      const r = await processDueAutomations();
      expect(r).toEqual({ processed: 1, sent: 0, done: 0, postponed: 1, skipped: 0, failed: 0 });
      expect(delivered).toBe(0);
      expect(updates).toHaveLength(1); // uma só atualização, na própria tarefa (sem criar outra): sem duplicidade
      expect(updates[0].patch).toMatchObject({ status: "agendado", claimed_at: null });
      expect(new Date(updates[0].patch.due_at as string).getTime()).toBeLessThan(new Date("2026-10-02T10:00:00-03:00").getTime());
    });

    it("sem horário permitido antes do início (silêncio até 8h, agendamento às 7h30): pulado com motivo explícito, sem adiar nem enviar", async () => {
      cfg = base(); cfg.settings = wide(cfg.settings); cfg.appointment!.starts_at = "2026-10-02T07:30:00-03:00"; updates.length = 0; delivered = 0;
      vi.setSystemTime(new Date("2026-10-02T06:30:00-03:00")); // 1h antes, dentro do silêncio
      const r = await processDueAutomations();
      expect(r).toEqual({ processed: 1, sent: 0, done: 0, postponed: 0, skipped: 1, failed: 0 });
      expect(delivered).toBe(0);
      expect(updates).toHaveLength(1);
      expect(updates[0].patch).toMatchObject({ status: "pulado" });
      expect(updates[0].patch.reason).toMatch(/Sem horário permitido antes do início/);
    });

    it("fora do expediente sem horário permitido antes do início (abre às 9h, agendamento às 9h): pulado, não vira adiamento até depois do horário", async () => {
      cfg = base(); cfg.settings = { ...cfg.settings!, booking_open: "09:00" }; cfg.appointment!.starts_at = "2026-10-02T09:00:00-03:00"; updates.length = 0; delivered = 0;
      vi.setSystemTime(new Date("2026-10-02T08:00:05-03:00"));
      const r = await processDueAutomations();
      expect(r.skipped).toBe(1);
      expect(r.postponed).toBe(0);
      expect(updates[0].patch.reason).toMatch(/Sem horário permitido antes do início/);
      expect(delivered).toBe(0);
    });

    it("tarefa adiada, processada de novo no horário permitido: envia uma vez só (nada de laço de reagendamento)", async () => {
      cfg = base(); cfg.settings = { ...wide(cfg.settings), quiet_end: "09:00" }; cfg.appointment!.starts_at = "2026-10-02T10:00:00-03:00"; updates.length = 0; delivered = 0; deliverResult = { ok: true, externalId: "x" };
      vi.setSystemTime(new Date("2026-10-02T08:50:00-03:00"));
      expect((await processDueAutomations()).postponed).toBe(1);
      vi.setSystemTime(new Date(updates[0].patch.due_at as string)); // a tarefa volta no horário que o motor marcou
      const r = await processDueAutomations();
      expect(r).toEqual({ processed: 1, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 0 });
      expect(delivered).toBe(1);
    });
  });

  it("opt-out: não envia", async () => {
    cfg = base(); cfg.optedOutAt = "2026-09-01T00:00:00Z"; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
  });

  it("sem canal/conversa: falha sem derrubar o motor", async () => {
    cfg = base(); cfg.conversation = null; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(updates[0].patch.reason).toMatch(/conversa/);
  });

  it("falha de entrega: registrada com o motivo real, sem corromper o estado", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: false, error: "janela de 24h expirada" };
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(updates.at(-1)!.patch.reason).toBe("janela de 24h expirada");
  });

  it("automação desligada (padrão de fábrica): não envia nada", async () => {
    cfg = base(); cfg.active = false; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates[0].patch.reason).toMatch(/desligada/);
  });

  it("reprocessamento depois que o cliente confirmou presença (status virou algo não elegível entretanto): não reenvia", async () => {
    // Simula a tarefa sendo processada de novo (ex.: reivindicação recuperada) depois que, nesse meio tempo,
    // o agendamento deixou de estar marcado/confirmado — a reconferência pega isso, não manda de novo.
    cfg = base(); cfg.appointment = null; updates.length = 0; deliverResult = { ok: true, externalId: "y" };
    const r = await processDueAutomations();
    expect(r.sent).toBe(0);
    expect(r.skipped).toBe(1);
  });

  describe("horário por dia da semana e feriados", () => {
    const row = (weekday: number, over: Record<string, unknown> = {}) => ({ weekday, is_open: true, open_time: "09:00:00", close_time: "18:00:00", book_from: null, book_until: null, ...over });
    const semana = (sabado: Record<string, unknown>) => [row(1), row(2), row(3), row(4), row(5), row(6, sabado), row(0, { is_open: false })];

    it("feriado cadastrado hoje: o lembrete não sai (empresa fechada), mesmo dentro do expediente da semana", async () => {
      cfg = base(); updates.length = 0; delivered = 0; deliverResult = { ok: true, externalId: "x" };
      cfg.exceptions = [{ day: "2026-10-01", kind: "fechado", label: "Recesso", open_time: null, close_time: null, book_from: null, book_until: null }];
      const r = await processDueAutomations(); // quinta 14:00, agendamento às 16:00
      expect(delivered).toBe(0);
      expect(r.sent).toBe(0);
      expect(r.skipped).toBe(1);
      expect(updates.at(-1)!.patch.reason).toMatch(/Sem horário permitido antes do início/);
    });

    it("feriado cadastrado em OUTRO dia não atrapalha o envio de hoje", async () => {
      cfg = base(); updates.length = 0; delivered = 0; deliverResult = { ok: true, externalId: "x" };
      cfg.exceptions = [{ day: "2026-10-02", kind: "fechado", label: null, open_time: null, close_time: null, book_from: null, book_until: null }];
      const r = await processDueAutomations();
      expect(r.sent).toBe(1);
    });

    it("sábado com horário próprio (08:00-13:00): dentro dele envia; depois das 13:00 não", async () => {
      cfg = base(); cfg.weekly = semana({ open_time: "08:00:00", close_time: "13:00:00" });
      cfg.appointment = { id: "agendamento-1", starts_at: "2026-10-03T16:00:00-03:00" };
      deliverResult = { ok: true, externalId: "x" };
      vi.setSystemTime(new Date("2026-10-03T10:00:00-03:00"));
      updates.length = 0; delivered = 0;
      expect((await processDueAutomations()).sent).toBe(1);
      vi.setSystemTime(new Date("2026-10-03T14:00:00-03:00"));
      updates.length = 0; delivered = 0;
      const r = await processDueAutomations();
      expect(r.sent).toBe(0);
      expect(delivered).toBe(0);
    });

    it("domingo fechado nos horários por dia: adia para o próximo dia aberto em vez de enviar", async () => {
      cfg = base(); cfg.weekly = semana({});
      cfg.appointment = { id: "agendamento-1", starts_at: "2026-10-06T10:00:00-03:00" }; // terça: ainda dá tempo
      vi.setSystemTime(new Date("2026-10-04T14:00:00-03:00")); // domingo
      updates.length = 0; delivered = 0; deliverResult = { ok: true, externalId: "x" };
      const r = await processDueAutomations();
      expect(r.postponed).toBe(1);
      expect(delivered).toBe(0);
      expect(new Date(updates[0].patch.due_at as string).getTime()).toBeGreaterThanOrEqual(new Date("2026-10-05T09:00:00-03:00").getTime());
    });
  });
});
