// Detecção automática de falta (processFaltaDeteccao, dentro de processDueAutomations): a transição de status
// é sempre por UPDATE condicional (reconferido na hora, nunca confia só no due_at da tarefa), e o reengajamento
// só é criado DEPOIS que a falta já aconteceu de verdade — nunca o contrário, e nunca mais de uma vez.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

let apptStatus: string;
let endsAtIso: string;
let reengagement: { id: string } | null;
const runUpdates: { patch: Record<string, unknown> }[] = [];
const runInserts: { row: Record<string, unknown> }[] = [];

function readChain(data: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit"]) c[m] = () => c;
  c.maybeSingle = async () => ({ data, error: null });
  return c;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "automations") {
        const filters: Record<string, unknown> = {};
        const c: Record<string, unknown> = {
          select: () => c,
          eq: (col: string, v: unknown) => { filters[col] = v; return c; },
          order: () => c,
          limit: () => c,
          maybeSingle: async () => {
            if (filters.id === "sistema-falta-deteccao") return { data: { kind: "falta_deteccao", active: true, steps: [] }, error: null };
            if (filters.kind === "falta") return { data: reengagement, error: null };
            return { data: null, error: null };
          },
        };
        return c;
      }
      if (table === "appointments") {
        return {
          update: () => {
            const filters: Record<string, unknown> = {};
            const c: Record<string, unknown> = {
              eq: (col: string, v: unknown) => { filters[col] = v; return c; },
              in: (col: string, v: unknown) => { filters[col] = v; return c; },
              lte: () => c,
              select: () => c,
              maybeSingle: async () => {
                const eligible = (filters.status as string[]).includes(apptStatus);
                if (!eligible) return { data: null, error: null };
                apptStatus = "faltou"; // efeito real: só acontece quando a condição bate
                return { data: { ends_at: endsAtIso }, error: null };
              },
            };
            return c;
          },
        };
      }
      if (table === "automation_runs") {
        return {
          update: (patch: Record<string, unknown>) => { runUpdates.push({ patch }); return { eq: async () => ({ data: null, error: null }) }; },
          insert: (row: Record<string, unknown>) => { runInserts.push({ row }); return Promise.resolve({ data: null, error: null }); },
        };
      }
      return readChain(null);
    },
    rpc: async () => ({ data: [RUN], error: null }),
  }),
}));
vi.mock("@/lib/core", () => ({ deliverToChannel: async () => ({ ok: true, externalId: "x" }) }));
vi.mock("@/lib/templates", () => ({ contactVars: async () => new Map(), renderTemplate: (b: string) => b }));

const { processDueAutomations } = await import("@/lib/automations");

const RUN = { id: "run-1", client_id: "empresa-1", automation_id: "sistema-falta-deteccao", contact_id: "contato-1", appointment_id: "agendamento-1", step: 0, created_at: "2026-10-01T10:00:00Z" };
const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

describe("Detecção automática de falta", () => {
  it("confirmado, 30+ min depois do ends_at: vira faltou", async () => {
    apptStatus = "confirmado"; endsAtIso = hoursAgo(1); reengagement = null; runUpdates.length = 0; runInserts.length = 0;
    const r = await processDueAutomations();
    expect(r.done).toBe(1);
    expect(apptStatus).toBe("faltou");
    expect(runUpdates.find((u) => u.patch.status === "concluido")).toBeTruthy();
  });

  it("marcado, 30+ min depois: vira faltou (mesma regra, outro estado elegível)", async () => {
    apptStatus = "marcado"; endsAtIso = hoursAgo(1); reengagement = null; runUpdates.length = 0; runInserts.length = 0;
    const r = await processDueAutomations();
    expect(r.done).toBe(1);
    expect(apptStatus).toBe("faltou");
  });

  it("já estava num estado final (compareceu): não marca faltou, só pula", async () => {
    apptStatus = "compareceu"; endsAtIso = hoursAgo(1); reengagement = null; runUpdates.length = 0; runInserts.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(apptStatus).toBe("compareceu"); // nunca sobrescrito
    expect(runUpdates[0].patch.status).toBe("pulado");
  });

  it("já estava cancelado: não marca faltou", async () => {
    apptStatus = "cancelado"; endsAtIso = hoursAgo(1); reengagement = null; runUpdates.length = 0; runInserts.length = 0;
    const r = await processDueAutomations();
    expect(r.skipped).toBe(1);
    expect(apptStatus).toBe("cancelado");
  });

  it("sem automação de reengajamento ativa: marca faltou, não cria nenhum automation_run novo", async () => {
    apptStatus = "marcado"; endsAtIso = hoursAgo(1); reengagement = null; runUpdates.length = 0; runInserts.length = 0;
    await processDueAutomations();
    expect(apptStatus).toBe("faltou");
    expect(runInserts).toHaveLength(0);
  });

  it("com automação de reengajamento ativa: marca faltou E cria a tarefa de reengajamento", async () => {
    apptStatus = "marcado"; endsAtIso = hoursAgo(1); reengagement = { id: "auto-falta-reengajamento" }; runUpdates.length = 0; runInserts.length = 0;
    await processDueAutomations();
    expect(apptStatus).toBe("faltou");
    expect(runInserts).toHaveLength(1);
    expect(runInserts[0].row).toMatchObject({ automation_id: "auto-falta-reengajamento", appointment_id: "agendamento-1", contact_id: "contato-1", status: "agendado" });
  });

  it("falta detectada há mais de 7 dias: corrige o status, mas NÃO cria reengajamento (mesmo com automação ativa)", async () => {
    apptStatus = "marcado"; endsAtIso = hoursAgo(24 * 8); reengagement = { id: "auto-falta-reengajamento" }; runUpdates.length = 0; runInserts.length = 0;
    const r = await processDueAutomations();
    expect(r.done).toBe(1);
    expect(apptStatus).toBe("faltou");
    expect(runInserts).toHaveLength(0); // nenhuma mensagem de "sentimos sua falta" pra algo de semanas atrás
    expect(runUpdates.find((u) => u.patch.status === "concluido")?.patch.reason).toMatch(/7 dias/);
  });

  it("execução duplicada da mesma detecção (ex.: reivindicação recuperada e reprocessada): só a primeira transiciona e só a primeira cria reengajamento", async () => {
    apptStatus = "confirmado"; endsAtIso = hoursAgo(1); reengagement = { id: "auto-falta-reengajamento" }; runUpdates.length = 0; runInserts.length = 0;
    const first = await processDueAutomations();
    const second = await processDueAutomations(); // mesmo RUN, chamado de novo — simula o reprocessamento
    expect(first.done).toBe(1);
    expect(second.skipped).toBe(1); // na segunda vez, status já é "faltou": não elegível, só pula
    expect(apptStatus).toBe("faltou"); // continua faltou, não foi "desfeito" nem reaplicado
    expect(runInserts).toHaveLength(1); // reengajamento criado só uma vez, não duas
  });
});
