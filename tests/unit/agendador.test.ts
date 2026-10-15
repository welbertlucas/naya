// Agendador de tarefas: o motor genérico (processOne, dentro de processDueAutomations) não decide o conteúdo
// de nenhuma automação — só as regras que valem pra qualquer uma. Testa cada regra isoladamente, com um "banco"
// na memória (mesmo estilo de tests/unit/pending-actions.test.ts), sem depender de rede nem de canal de verdade.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Config = {
  automation: { active: boolean; kind?: string; steps: { text?: string }[] } | null;
  appointment?: { id: string; starts_at: string } | null;
  contact: { opted_out_at: string | null } | null;
  client: { timezone: string } | null;
  settings: { quiet_start: string; quiet_end: string } | null;
  conversation: { id: string } | null;
  replied: { id: string } | null;
  runs: unknown[];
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
    return {
      from: (table: string) => {
        if (table === "automations") return readChain(cfg.automation);
        if (table === "appointments") return readChain(cfg.appointment ?? null);
        if (table === "contacts") return readChain(cfg.contact);
        if (table === "clients") return readChain(cfg.client);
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
let throwOnce = false;
vi.mock("@/lib/core", () => ({
  deliverToChannel: async () => {
    if (throwOnce) { throwOnce = false; throw new Error("falha inesperada, não um {ok:false} tratado"); }
    return deliverResult;
  },
}));
vi.mock("@/lib/templates", () => ({
  contactVars: async () => new Map([["contato-1", { primeiro_nome: "Carla" }]]),
  renderTemplate: (body: string, vars: Record<string, string>) => body.replace(/\{([a-z_]+)\}/g, (w, k) => vars[k] ?? w),
}));

const { processDueAutomations } = await import("@/lib/automations");

const RUN = { id: "run-1", client_id: "empresa-1", automation_id: "auto-1", contact_id: "contato-1", step: 0, created_at: "2026-10-01T10:00:00Z" };
const base = (): Config => ({
  automation: { active: true, steps: [{ text: "Oi {primeiro_nome}, confirma seu horário?" }] },
  contact: { opted_out_at: null },
  client: { timezone: "America/Sao_Paulo" },
  settings: { quiet_start: "21:00", quiet_end: "08:00" },
  conversation: { id: "conv-1" },
  replied: null,
  runs: [RUN],
});

describe("Motor do agendador: processDueAutomations", () => {
  // Congela "agora" num horário de dia (fora do silêncio 21h-8h) por padrão: sem isso, estes testes ficam reféns
  // da hora real de quando a suíte roda — mesma classe de bug já corrigida hoje na fixture de booking_holds.
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00")); });
  afterEach(() => vi.useRealTimers());

  it("manda a mensagem pelo canal, com as variáveis do contato, e marca enviado", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: true, externalId: "wamid.1" };
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 1, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 0 });
    expect(updates).toEqual([{ patch: { send_started_at: expect.any(String) } }, { patch: { status: "enviado", sent_at: expect.any(String), provider_id: "wamid.1" } }]);
  });

  it("automação desligada: pula, não manda nada", async () => {
    cfg = base(); cfg.automation = { active: false, steps: [] }; updates.length = 0; deliverResult = { ok: true, externalId: "x" };
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 1, sent: 0, done: 0, postponed: 0, skipped: 1, failed: 0 });
    expect(updates[0].patch).toMatchObject({ status: "pulado" });
  });

  it("contato que pediu para sair: pula, mesmo com a automação ligada", async () => {
    cfg = base(); cfg.contact = { opted_out_at: "2026-09-01T00:00:00Z" }; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates[0].patch.reason).toMatch(/sair/);
  });

  it("cliente já respondeu desde que a tarefa foi criada: pula, não manda mensagem obsoleta", async () => {
    cfg = base(); cfg.replied = { id: "msg-nova" }; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(updates[0].patch.reason).toMatch(/já respondeu/);
  });

  // Regressão (14/10/2026): o cliente respondia "Confirmo" à confirmação 24h antes e o lembrete era pulado como
  // "Cliente já respondeu". O lembrete avisa de um horário válido e não pode ser cancelado por mensagem do cliente.
  it("lembrete: cliente respondeu (ex.: 'Confirmo') depois que a tarefa foi criada, e o lembrete É enviado", async () => {
    cfg = base();
    cfg.automation = { active: true, kind: "lembrete", steps: [{ text: "Oi {primeiro_nome}, seu horário é daqui a pouco." }] };
    cfg.appointment = { id: "ag-1", starts_at: "2026-10-01T16:00:00-03:00" };
    cfg.settings = { quiet_start: "21:00", quiet_end: "08:00", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "00:00", booking_close: "23:59" } as Config["settings"];
    cfg.replied = { id: "msg-confirmo" };
    cfg.runs = [{ ...RUN, appointment_id: "ag-1" }];
    updates.length = 0; deliverResult = { ok: true, externalId: "wamid.2" };
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 1, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 0 });
    expect(updates.at(-1)?.patch).toMatchObject({ status: "enviado", provider_id: "wamid.2" });
  });

  it("horário silencioso: adia para depois do silêncio, continua agendado (não conta como enviado nem falhou)", async () => {
    cfg = base(); updates.length = 0;
    vi.setSystemTime(new Date("2026-10-01T22:00:00-03:00")); // dentro do silêncio (21h-8h)
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 1, sent: 0, done: 0, postponed: 1, skipped: 0, failed: 0 });
    expect(updates[0].patch).toMatchObject({ status: "agendado", claimed_at: null });
    expect(typeof updates[0].patch.due_at).toBe("string");
  });

  it("sem conversa em nenhum canal: falha (não tem por onde mandar)", async () => {
    cfg = base(); cfg.conversation = null; updates.length = 0;
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(updates[0].patch.reason).toMatch(/conversa/);
  });

  it("canal recusou o envio: registra a falha com o motivo de verdade, não mascara", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: false, error: "número desconectado" };
    const r = await processDueAutomations();
    expect(r.failed).toBe(1);
    expect(updates.at(-1)!.patch.reason).toBe("número desconectado");
  });

  it("exceção não tratada numa tarefa (não um {ok:false} já tratado) não derruba o lote: só aquela vira falhou, as outras seguem normalmente", async () => {
    cfg = base(); updates.length = 0; deliverResult = { ok: true, externalId: "x" };
    cfg.runs = [RUN, { ...RUN, id: "run-2" }];
    throwOnce = true; // só a primeira chamada de deliverToChannel lança
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 2, sent: 1, done: 0, postponed: 0, skipped: 0, failed: 1 });
    expect(updates.find((u) => u.patch.status === "falhou")!.patch).toMatchObject({ reason: expect.stringContaining("falha inesperada") });
    expect(updates.find((u) => u.patch.status === "enviado")!.patch).toMatchObject({ status: "enviado" });
  });

  it("nada vencido: não faz nada", async () => {
    cfg = base(); cfg.runs = []; updates.length = 0;
    const r = await processDueAutomations();
    expect(r).toEqual({ processed: 0, sent: 0, done: 0, postponed: 0, skipped: 0, failed: 0 });
    expect(updates).toHaveLength(0);
  });
});
