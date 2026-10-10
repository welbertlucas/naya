// NPS automático pós-encerramento: processNps cria (ou reaproveita) o convite em nps_invites e manda o link.
// Mesmo estilo de mock das demais automações (lembrete/confirmacao/encerramento).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Config = {
  active: boolean;
  optedOutAt: string | null;
  recentInvite: { id: string } | null; // checagem de 30 dias
  existingInvite: { token: string } | null; // convite já existente pra ESTA conversa (reprocessamento/manual)
  appointment: { id: string; professional_id: string | null } | null; // 'compareceu' mais recente
  conversation: { channels: { kind: string } } | null;
  settings: { quiet_start: string; quiet_end: string; booking_days: number[]; booking_open: string; booking_close: string } | null;
  insertedToken: string | null; // null = o banco descartou o insert (janela de 30 dias, corrida)
  runs: unknown[];
};
let cfg: Config;
const updates: { table: string; patch: Record<string, unknown> }[] = [];
const inserts: { table: string; row: Record<string, unknown> }[] = [];
const delivered: { conversationId: string; msg: { text: string } }[] = [];
let deliverResult: unknown;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const readChain = (data: unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gte", "order", "limit"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data, error: null });
      return c;
    };
    const windowChain = (rows: unknown[]) => ({ select: () => ({ eq: () => ({ in: () => ({ gte: async () => ({ data: rows, error: null }) }) }) }) });
    let npsInvitesCall = 0;
    return {
      from: (table: string) => {
        if (table === "automations") return readChain({ kind: "nps", active: cfg.active, steps: [{ text: "Avalie: {link}" }] });
        if (table === "contacts") return readChain({ opted_out_at: cfg.optedOutAt });
        if (table === "clients") return readChain({ timezone: "America/Sao_Paulo" });
        if (table === "client_settings") return readChain(cfg.settings);
        if (table === "appointments") return readChain(cfg.appointment);
        if (table === "conversations") {
          return { ...readChain(cfg.conversation), update: () => ({ eq: async () => ({ data: null, error: null }) }) };
        }
        if (table === "nps_invites") {
          npsInvitesCall++;
          // 1ª leitura = janela de 30 dias (invite-window.ts: select/eq/in/gte, devolve lista); a 2ª = convite da conversa.
          if (npsInvitesCall === 1) return windowChain(cfg.recentInvite ? [{ contact_id: "contato-1" }] : []);
          const data = cfg.existingInvite;
          return {
            ...readChain(data),
            insert: (row: Record<string, unknown>) => {
              inserts.push({ table, row });
              const result = async () => ({ data: cfg.insertedToken ? { token: cfg.insertedToken } : null, error: null });
              return { select: () => ({ single: result, maybeSingle: result }) };
            },
          };
        }
        if (table === "survey_invites") return windowChain([]);
        if (table === "automation_runs") {
          return { update: (patch: Record<string, unknown>) => { updates.push({ table, patch }); return { eq: async () => ({ data: null, error: null }) }; } };
        }
        return readChain(null);
      },
      rpc: async () => ({ data: cfg.runs, error: null }),
    };
  },
}));
vi.mock("@/lib/core", () => ({ deliverToChannel: async (_c: string, conversationId: string, msg: { text: string }) => { delivered.push({ conversationId, msg }); return deliverResult; } }));
vi.mock("@/lib/templates", () => ({
  contactVars: async () => new Map([["contato-1", { primeiro_nome: "Carla" }]]),
  renderTemplate: (body: string, vars: Record<string, string>) => body.replace(/\{([a-z_]+)\}/g, (w, k) => vars[k] ?? w),
}));

const { processDueAutomations } = await import("@/lib/automations");

const RUN = { id: "run-1", client_id: "empresa-1", automation_id: "auto-nps", contact_id: "contato-1", appointment_id: null, conversation_id: "conv-1", step: 0, created_at: "2026-10-01T05:00:00Z" };

const base = (): Config => ({
  active: true,
  optedOutAt: null,
  recentInvite: null,
  existingInvite: null,
  appointment: { id: "agendamento-1", professional_id: "pro-1" },
  conversation: { channels: { kind: "whatsapp" } },
  settings: { quiet_start: "21:00", quiet_end: "08:00", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "06:00", booking_close: "22:00" },
  insertedToken: "token-novo",
  runs: [RUN],
});

describe("NPS automático pós-encerramento", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00")); });
  afterEach(() => vi.useRealTimers());

  it("cria o convite, manda o link certo e marca como enviado", async () => {
    cfg = base(); updates.length = 0; inserts.length = 0; delivered.length = 0; deliverResult = { ok: true, externalId: "x" };
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 1, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 0 });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].row).toMatchObject({ conversation_id: "conv-1", appointment_id: "agendamento-1", professional_id: "pro-1", channel: "whatsapp", created_by_name: "Naya" });
    expect(delivered[0].msg.text).toContain("/pesquisa/token-novo");
    const final = updates.find((u) => u.patch.status === "enviado");
    expect(final).toBeTruthy();
  });

  it("já existe um convite pra esta conversa (reprocessamento ou convite manual): reaproveita o token, não cria outro", async () => {
    cfg = base(); cfg.existingInvite = { token: "token-ja-existe" }; inserts.length = 0; delivered.length = 0; deliverResult = { ok: true, externalId: "x" };
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(inserts).toHaveLength(0);
    expect(delivered[0].msg.text).toContain("/pesquisa/token-ja-existe");
  });

  it("contato já recebeu NPS nos últimos 30 dias: pula, sem criar convite nem enviar", async () => {
    cfg = base(); cfg.recentInvite = { id: "invite-recente" }; inserts.length = 0; delivered.length = 0; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(inserts).toHaveLength(0);
    expect(delivered).toHaveLength(0);
    expect(updates[0].patch.reason).toMatch(/30 dias/);
  });

  it("contato sem NPS nos últimos 30 dias (nenhum invite dentro da janela): segue normalmente e envia", async () => {
    // A consulta real (gte(created_at, agora-30d)) é quem filtra isso no banco — aqui simulamos o resultado "nada
    // encontrado dentro da janela", que é exatamente o que libera o envio.
    cfg = base(); cfg.recentInvite = null; inserts.length = 0; delivered.length = 0; deliverResult = { ok: true, externalId: "x" };
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(inserts).toHaveLength(1);
  });

  it("o banco descartou o insert (outra operação criou o convite ao mesmo tempo): pula, sem enviar nada", async () => {
    cfg = base(); cfg.insertedToken = null; inserts.length = 0; delivered.length = 0; updates.length = 0;
    const r = await processDueAutomations();
    expect(r).toMatchObject({ skipped: 1, sent: 0, failed: 0 });
    expect(delivered).toHaveLength(0);
    expect(updates.at(-1)!.patch).toMatchObject({ status: "pulado" });
    expect(String(updates.at(-1)!.patch.reason)).toMatch(/30 dias/);
  });

  it("automação desligada: não envia", async () => {
    cfg = base(); cfg.active = false; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates[0].patch.reason).toMatch(/desligada/);
  });

  it("opt-out: não envia", async () => {
    cfg = base(); cfg.optedOutAt = "2026-09-01T00:00:00Z"; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
  });

  it("fora do horário comercial: adia", async () => {
    cfg = base(); cfg.settings!.booking_open = "09:00"; cfg.settings!.booking_close = "18:00"; updates.length = 0;
    vi.setSystemTime(new Date("2026-10-01T05:00:00-03:00"));
    const r = await processDueAutomations();
    expect(r.postponed).toBe(1);
  });

  it("dentro do horário silencioso: adia", async () => {
    cfg = base(); cfg.settings!.booking_open = "00:00"; cfg.settings!.booking_close = "23:59"; updates.length = 0;
    vi.setSystemTime(new Date("2026-10-01T22:00:00-03:00"));
    const r = await processDueAutomations();
    expect(r.postponed).toBe(1);
  });

  it("sem agendamento 'compareceu' (contato nunca agendou): cria o convite assim mesmo, sem professional_id", async () => {
    cfg = base(); cfg.appointment = null; inserts.length = 0; deliverResult = { ok: true, externalId: "x" };
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(inserts[0].row).toMatchObject({ appointment_id: null, professional_id: null });
  });

  it("sem canal/conversa: falha sem derrubar o motor", async () => {
    cfg = base(); cfg.conversation = null; inserts.length = 0; updates.length = 0; deliverResult = null;
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
  });

  it("falha de entrega: registrada com o motivo real, mas o convite já criado continua lá (não some)", async () => {
    cfg = base(); updates.length = 0; inserts.length = 0; deliverResult = { ok: false, error: "número desconectado" };
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(updates.at(-1)!.patch.reason).toBe("número desconectado");
    expect(inserts).toHaveLength(1); // o convite foi criado antes do envio: não é desfeito numa falha de entrega
  });

  it("tarefa sem conversation_id: falha sem derrubar o motor", async () => {
    cfg = base(); cfg.runs = [{ ...RUN, conversation_id: null }]; updates.length = 0; inserts.length = 0; delivered.length = 0;
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(updates[0].patch.reason).toMatch(/conversa/);
    expect(inserts).toHaveLength(0);
    expect(delivered).toHaveLength(0);
  });
});
