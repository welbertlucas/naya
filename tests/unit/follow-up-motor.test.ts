// Follow-up de contatos sem agendamento no motor (processMessage, kind 'lead_sem_agendamento'), com banco simulado: cada dia é
// uma execução (passo), o texto vem do passo, e tudo é reconferido na hora do envio (parar quando, descadastro, silêncio, teto
// diário, janela de 24h do WhatsApp). Mesmo estilo de tests/unit/lembrete.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Filters = Record<string, unknown>;
type Cfg = {
  active: boolean;
  stopWhen: string[] | null;
  steps: { days: number; text: string }[];
  optedOut: boolean;
  quiet: boolean;
  kind: string; // canal da conversa mais recente
  repliedAny: boolean; // escreveu depois do evento em QUALQUER conversa (busca do "parar quando")
  repliedLatest: boolean; // escreveu na conversa mais recente (checagem antiga do processMessage)
  apptSince: boolean; // agendou depois do evento
  stopError?: "conversas" | "mensagens" | "agendamentos";
  sentToday: number;
  lastInbound: string | null;
  runs: Record<string, unknown>[];
};
let cfg: Cfg;
const updates: { id: unknown; patch: Record<string, unknown> }[] = [];
const delivered: { text: string; opts?: unknown }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain = (table: string, head = false) => {
      const f: Filters = {};
      const c: Record<string, unknown> = {};
      for (const m of ["select", "limit", "neq", "update"]) c[m] = () => c;
      c.eq = (k: string, v: unknown) => { f[k] = v; return c; };
      c.in = (k: string, v: unknown) => { f[`in:${k}`] = v; return c; };
      c.gt = (k: string, v: unknown) => { f[`gt:${k}`] = v; return c; };
      c.gte = () => c;
      c.order = () => { f.order = true; return c; };
      c.maybeSingle = async () => {
        switch (table) {
          case "automations": return { data: { kind: "lead_sem_agendamento", active: cfg.active, steps: cfg.steps, stop_when: cfg.stopWhen }, error: null };
          case "contacts": return { data: { opted_out_at: cfg.optedOut ? "2026-01-01T00:00:00Z" : null }, error: null };
          case "clients": return { data: { timezone: "America/Sao_Paulo" }, error: null };
          case "client_settings": return { data: { quiet_start: cfg.quiet ? "00:00" : "03:00", quiet_end: cfg.quiet ? "23:59" : "03:01", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "00:00", booking_close: "23:59" }, error: null };
          case "messages":
            if (f["in:conversation_id"]) return cfg.stopError === "mensagens" ? { data: null, error: { message: "falha" } } : { data: cfg.repliedAny ? { id: 1 } : null, error: null };
            if (f["gt:created_at"]) return { data: cfg.repliedLatest ? { id: 2 } : null, error: null };
            return { data: cfg.lastInbound ? { created_at: cfg.lastInbound } : null, error: null };
          case "appointments": return cfg.stopError === "agendamentos" ? { data: null, error: { message: "falha" } } : { data: cfg.apptSince ? { id: "ag-novo" } : null, error: null };
          default: return { data: null, error: null };
        }
      };
      c.then = (ok: (v: unknown) => unknown) => ok(
        head ? { count: cfg.sentToday, data: null, error: null }
          : table === "conversations" ? { data: [{ id: "conv-1" }, { id: "conv-2" }], error: cfg.stopError === "conversas" ? { message: "falha" } : null }
          : { data: null, error: null });
      return c;
    };
    return {
      from: (table: string) => ({
        select: (_cols: string, opts?: { head?: boolean }) => chain(table, !!opts?.head),
        update: (patch: Record<string, unknown>) => ({ eq: async (_k: string, id: unknown) => { if (table === "automation_runs") updates.push({ id, patch }); return { data: null, error: null }; } }),
      }),
      rpc: async () => ({ data: cfg.runs, error: null }),
    };
  },
}));
vi.mock("@/lib/conversation-pick", () => ({ latestDeliverableConversation: async () => ({ id: "conv-1", kind: cfg.kind }) }));
vi.mock("@/lib/core", () => ({ deliverToChannel: async (_c: string, _conv: string, msg: { text: string }, _record?: unknown, opts?: unknown) => { delivered.push({ text: msg.text, opts }); return { ok: true, externalId: "x" }; } }));
vi.mock("@/lib/templates", () => ({
  contactVars: async () => new Map([["contato-1", { primeiro_nome: "Carla", empresa: "Studio", assistente: "Naya" }]]),
  renderTemplate: (b: string, v: Record<string, string>) => b.replace(/\{([a-z_]+)\}/g, (w, k) => v[k] ?? w),
}));

const { processDueAutomations } = await import("@/lib/automations");

const STEPS = [{ days: 1, text: "Dia um, {primeiro_nome}" }, { days: 3, text: "Dia três, {primeiro_nome}" }, { days: 7, text: "Dia sete, {primeiro_nome}" }];
const run = (id: string, step: number, extra: Record<string, unknown> = {}) => ({
  id, client_id: "empresa-1", automation_id: "auto-fu", contact_id: "contato-1", appointment_id: null, conversation_id: "conv-0", step, created_at: "2026-10-01T10:00:00Z", ...extra,
});
const base = (over: Partial<Cfg> = {}): Cfg => ({
  active: true, stopWhen: ["respondeu", "agendamento_mudou"], steps: STEPS, optedOut: false, quiet: false, kind: "telegram", repliedAny: false, repliedLatest: false, apptSince: false,
  sentToday: 0, lastInbound: null, runs: [run("r1", 0)], ...over,
});
const statusOf = (id: string) => updates.filter((u) => u.id === id && u.patch.status).at(-1)?.patch;

describe("Follow-up de contatos sem agendamento (motor)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-08T15:00:00-03:00")); updates.length = 0; delivered.length = 0; });
  afterEach(() => vi.useRealTimers());

  it("cada execução usa o texto do SEU passo (a sequência não é fixa no motor) e marca como enviada", async () => {
    cfg = base({ runs: [run("r1", 0), run("r2", 1), run("r3", 2)] });
    expect((await processDueAutomations()).sent).toBe(3);
    expect(delivered.map((d) => d.text)).toEqual(["Dia um, Carla", "Dia três, Carla", "Dia sete, Carla"]);
    expect(statusOf("r3")?.status).toBe("enviado");
  });
  it("follow-up NUNCA pede a exceção transacional do modo teste (F12)", async () => {
    cfg = base({ runs: [run("r1", 0)] });
    await processDueAutomations();
    expect(delivered).toHaveLength(1); expect(delivered[0].opts).toBeUndefined();
  });
  it("sequência personalizada, de outro tamanho: o passo 3 de [2, 5, 10, 14] sai com o texto dele", async () => {
    cfg = base({ steps: [2, 5, 10, 14].map((days) => ({ days, text: `Dia ${days}, {primeiro_nome}` })), runs: [run("r4", 3)] });
    expect((await processDueAutomations()).sent).toBe(1);
    expect(delivered[0].text).toBe("Dia 14, Carla");
  });
  it("passo que não existe mais (a empresa removeu um dia depois de criada a execução): pulada, nada enviado", async () => {
    cfg = base({ steps: STEPS.slice(0, 2), runs: [run("r3", 2)] });
    expect((await processDueAutomations()).skipped).toBe(1);
    expect(delivered).toHaveLength(0);
  });

  describe("parar quando", () => {
    it("o contato respondeu (em QUALQUER canal): cancela todas as pendentes, sem enviar", async () => {
      cfg = base({ repliedAny: true, runs: [run("r1", 0), run("r2", 1), run("r3", 2)] });
      const r = await processDueAutomations();
      expect(r).toMatchObject({ skipped: 3, sent: 0 });
      expect(delivered).toHaveLength(0);
      expect(String(statusOf("r2")?.reason)).toMatch(/respondeu/);
    });
    it("o contato agendou depois do evento: pula", async () => {
      cfg = base({ apptSince: true });
      expect((await processDueAutomations()).skipped).toBe(1);
      expect(String(statusOf("r1")?.reason)).toMatch(/agendou/);
    });
    it("sem stop_when configurado, a resposta em outra conversa não interrompe", async () => {
      cfg = base({ stopWhen: null, repliedAny: true });
      expect((await processDueAutomations()).sent).toBe(1);
    });
    it("resposta na conversa mais recente continua interrompendo (checagem que já existia)", async () => {
      cfg = base({ stopWhen: null, repliedLatest: true });
      expect((await processDueAutomations()).skipped).toBe(1);
    });
    for (const stopError of ["conversas", "mensagens"] as const) {
      it(`falha ao ler ${stopError}: NÃO envia; volta para a fila (tentativa +1) e, na 3ª, falha sem enviar`, async () => {
        cfg = base({ stopError });
        expect((await processDueAutomations()).postponed).toBe(1);
        expect(statusOf("r1")).toMatchObject({ status: "agendado", attempts: 1 });
        updates.length = 0;
        cfg = base({ stopError, runs: [run("r1", 0, { attempts: 2 })] });
        expect((await processDueAutomations()).failed).toBe(1);
        expect(statusOf("r1")).toMatchObject({ status: "falhou", attempts: 3 });
        expect(delivered).toHaveLength(0);
      });
    }
  });

  describe("proteções que continuam valendo", () => {
    it("máquina desligada, descadastro e teto diário", async () => {
      cfg = base({ active: false });
      await processDueAutomations();
      expect(String(statusOf("r1")?.reason)).toMatch(/desligada/);
      cfg = base({ optedOut: true }); updates.length = 0;
      await processDueAutomations();
      expect(String(statusOf("r1")?.reason)).toMatch(/optou por sair/);
      cfg = base({ sentToday: 3 }); updates.length = 0;
      await processDueAutomations();
      expect(String(statusOf("r1")?.reason)).toMatch(/Limite diário/);
      expect(delivered).toHaveLength(0);
    });
    it("silêncio global adia (volta para a fila), nunca pula", async () => {
      cfg = base({ quiet: true });
      expect((await processDueAutomations()).postponed).toBe(1);
      expect(statusOf("r1")).toMatchObject({ status: "agendado" });
    });
    it("WhatsApp oficial fora da janela de 24h: fora_da_janela, não envia", async () => {
      cfg = base({ kind: "whatsapp", lastInbound: "2026-10-01T10:00:00Z" });
      await processDueAutomations();
      expect(statusOf("r1")?.status).toBe("fora_da_janela");
      expect(delivered).toHaveLength(0);
    });
    it("variável que não existe nunca sai crua", async () => {
      cfg = base({ steps: [{ days: 1, text: "Oi {primeiro_nome}, seu {servico}" }] });
      await processDueAutomations();
      expect(String(statusOf("r1")?.reason)).toMatch(/não existe para este follow-up/);
      expect(delivered).toHaveLength(0);
    });
  });
});
