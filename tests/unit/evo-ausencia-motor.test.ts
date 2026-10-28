// Motor da máquina "Ativos sem passagem" (processAusencia, em src/lib/automations.ts): reconfere tudo na hora de enviar. Banco simulado, sem rede.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Cfg = {
  active: boolean;
  steps: unknown;
  members: { active: boolean | null; last_access_date: string | null }[];
  optedOutAt: string | null;
  settings: { quiet_start: string; quiet_end: string; booking_days: number[]; booking_open: string; booking_close: string } | null;
  sentToday: number;
  firstContactAt: string | null;
  conversation: { id: string } | null;
  deliver: unknown;
  runs: unknown[];
};
let cfg: Cfg;
const updates: { table: string; patch: Record<string, unknown> }[] = [];
const delivered: { conv: string; text: string }[] = [];
const opened: string[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain = (table: string) => {
      let head = false;
      const c: Record<string, unknown> = {};
      for (const m of ["eq", "in", "order", "limit", "gt", "gte", "is", "like"]) c[m] = () => c;
      c.select = (_cols?: string, opts?: { head?: boolean }) => { head = !!opts?.head; return c; };
      const one = (): unknown => {
        switch (table) {
          case "automations": return { kind: "ativos_sem_passagem", active: cfg.active, steps: cfg.steps, survey_id: null, trigger_event: null, archived_at: null, channels: null, stop_when: null };
          case "contacts": return { opted_out_at: cfg.optedOutAt, first_contact_at: cfg.firstContactAt };
          case "clients": return { timezone: "America/Sao_Paulo" };
          case "client_settings": return cfg.settings;
          default: return null;
        }
      };
      c.maybeSingle = async () => ({ data: one(), error: null });
      c.then = (ok: (v: unknown) => unknown) => {
        if (table === "evo_members") return Promise.resolve({ data: cfg.members, error: null }).then(ok);
        if (table === "automation_runs" && head) return Promise.resolve({ count: cfg.sentToday, data: null, error: null }).then(ok);
        return Promise.resolve({ data: null, error: null }).then(ok);
      };
      c.update = (patch: Record<string, unknown>) => { updates.push({ table, patch }); return { eq: async () => ({ data: null, error: null }) }; };
      return c;
    };
    return { from: (t: string) => chain(t), rpc: async () => ({ data: cfg.runs, error: null }) };
  },
}));
vi.mock("@/lib/core", () => ({
  deliverToChannel: async (_c: string, conv: string, msg: { text: string }) => { delivered.push({ conv, text: msg.text }); return cfg.deliver; },
  whyNotDelivered: async () => "Canal desconectado.",
}));
vi.mock("@/lib/evo/outbound", () => ({ findWhatsAppConversation: async (_db: unknown, _c: string, contact: string) => { opened.push(contact); return cfg.conversation; } }));
vi.mock("@/lib/templates", () => ({
  contactVars: async () => new Map([["aluno-1", { primeiro_nome: "Carla", nome: "Carla Souza", empresa: "Academia Exemplo" }]]),
  renderTemplate: (body: string, vars: Record<string, string>) => body.replace(/\{(\w+)\}/g, (w, k: string) => vars[k] ?? w),
}));

const { processDueAutomations } = await import("@/lib/automations");

const RUN = { id: "run-1", client_id: "empresa-1", automation_id: "auto-ausencia", contact_id: "aluno-1", appointment_id: null, conversation_id: null, step: 0, created_at: "2026-10-28T10:00:00Z", channel: "whatsapp", event_key: "ausencia:2026-10-14" };
const base = (): Cfg => ({
  active: true,
  steps: [{ text: "Oi, {primeiro_nome}! Faz {dias} dias que você não passa. {empresa} sente sua falta.", days: 14 }],
  members: [{ active: true, last_access_date: "2026-10-14" }],
  optedOutAt: null,
  settings: { quiet_start: "21:00", quiet_end: "08:00", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "06:00", booking_close: "22:00" },
  sentToday: 0,
  firstContactAt: "2026-09-01T10:00:00Z",
  conversation: { id: "conv-1" },
  deliver: { ok: true, externalId: "ext-1" },
  runs: [RUN],
});
const go = async (over: Partial<Cfg> = {}, run: Record<string, unknown> = RUN) => {
  cfg = { ...base(), ...over, runs: [run] }; updates.length = 0; delivered.length = 0; opened.length = 0;
  return processDueAutomations();
};
const last = (status: string) => updates.find((u) => u.table === "automation_runs" && u.patch.status === status)?.patch;

describe("Ativos sem passagem: envio", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-28T14:00:00-03:00")); });
  afterEach(() => vi.useRealTimers());

  it("aluno ainda ausente, no horário, que já escreveu: usa a conversa que ele tem, manda a mensagem com o nome, a empresa e os dias, e marca como enviada", async () => {
    const r = await go();
    expect(r).toEqual({ processed: 1, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 0 });
    expect(opened).toEqual(["aluno-1"]);
    expect(delivered).toEqual([{ conv: "conv-1", text: "Oi, Carla! Faz 14 dias que você não passa. Academia Exemplo sente sua falta." }]);
    expect(last("enviado")).toBeTruthy();
  });
  it("os dias da mensagem são os da ausência real (última passagem até hoje), não os configurados", async () => {
    await go({ members: [{ active: true, last_access_date: "2026-10-08" }] }, { ...RUN, event_key: "ausencia:2026-10-08" });
    expect(delivered[0].text).toContain("Faz 20 dias");
  });
  it("máquina desligada depois de a execução entrar na fila: pula, não manda", async () => {
    const r = await go({ active: false });
    expect(r.skipped).toBe(1);
    expect(last("pulado")?.reason).toBe("Máquina desligada.");
    expect(delivered).toHaveLength(0);
    expect(opened).toHaveLength(0);
  });
  it("o aluno passou na catraca depois da data da ausência: pula (uma mensagem por ausência)", async () => {
    const r = await go({ members: [{ active: true, last_access_date: "2026-10-27" }] });
    expect(r.skipped).toBe(1);
    expect(last("pulado")?.reason).toContain("passou na catraca depois");
    expect(delivered).toHaveLength(0);
  });
  it("o aluno deixou de ser ativo (ou sumiu do espelho): pula", async () => {
    expect((await go({ members: [{ active: false, last_access_date: "2026-10-14" }] })).skipped).toBe(1);
    expect(last("pulado")?.reason).toContain("não está mais ativo");
    expect((await go({ members: [] })).skipped).toBe(1);
    expect(delivered).toHaveLength(0);
  });
  it("quem pediu para sair não recebe", async () => {
    const r = await go({ optedOutAt: "2026-10-20T10:00:00Z" });
    expect(r.skipped).toBe(1);
    expect(last("pulado")?.reason).toContain("optou por sair");
    expect(delivered).toHaveLength(0);
  });
  it("sem texto definido ou execução sem a data: não manda", async () => {
    expect((await go({ steps: [{ days: 14 }] })).skipped).toBe(1);
    expect((await go({}, { ...RUN, event_key: null })).failed).toBe(1);
    expect(delivered).toHaveLength(0);
  });
  it("texto com informação que o aluno não tem: pula em vez de mandar a chave crua", async () => {
    const r = await go({ steps: [{ text: "Oi {primeiro_nome}, seu plano {plano}", days: 14 }] });
    expect(r.skipped).toBe(1);
    expect(delivered).toHaveLength(0);
  });
});

describe("Ativos sem passagem: quando e por onde", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-28T14:00:00-03:00")); });
  afterEach(() => vi.useRealTimers());

  it("fora do horário de funcionamento ou no silêncio: adia, nunca pula", async () => {
    vi.setSystemTime(new Date("2026-10-28T05:00:00-03:00"));
    const r = await go({ settings: { ...base().settings!, booking_open: "09:00", booking_close: "18:00" } });
    expect(r.postponed).toBe(1);
    const p = last("agendado");
    expect(p).toBeTruthy();
    expect(new Date(String(p!.due_at)).getTime()).toBeGreaterThan(Date.now());
    expect(delivered).toHaveLength(0);
    vi.setSystemTime(new Date("2026-10-28T22:30:00-03:00"));
    expect((await go()).postponed).toBe(1);
  });
  it("teto de 100 por dia: com 100 já enviadas hoje, adia para o dia seguinte; com 99, ainda manda", async () => {
    const r = await go({ sentToday: 100 });
    expect(r.postponed).toBe(1);
    const due = new Date(String(last("agendado")!.due_at)).getTime();
    expect(due).toBeGreaterThan(new Date("2026-10-29T00:00:00-03:00").getTime());
    expect(delivered).toHaveLength(0);
    expect((await go({ sentToday: 99 })).sent).toBe(1);
  });
  it("aluno que nunca escreveu (sem primeiro contato): pula com o motivo, sem procurar conversa e sem enviar (a Naya não puxa conversa)", async () => {
    const r = await go({ firstContactAt: null });
    expect(r.skipped).toBe(1);
    expect(last("pulado")?.reason).toContain("ainda não fez o primeiro contato");
    expect(opened).toHaveLength(0);
    expect(delivered).toHaveLength(0);
  });
  it("já escreveu, mas não há conversa de WhatsApp por onde enviar (ex.: só Instagram): pula com o motivo e não envia", async () => {
    const r = await go({ conversation: null });
    expect(r.skipped).toBe(1);
    expect(last("pulado")?.reason).toBe("Não há conversa de WhatsApp com o aluno por onde enviar.");
    expect(delivered).toHaveLength(0);
  });
  it("falha de envio do canal vira falha com o motivo; envio incerto nunca é reenviado", async () => {
    expect((await go({ deliver: { ok: false, error: "Número inválido no WhatsApp", reason: "permanent" } })).failed).toBe(1);
    expect(last("falhou")?.reason).toBe("Número inválido no WhatsApp");
    expect((await go({ deliver: { ok: false, error: "tempo esgotado", reason: "uncertain" } })).failed).toBe(1);
    expect(last("envio_incerto")).toBeTruthy();
    expect(delivered).toHaveLength(1);
  });
});
