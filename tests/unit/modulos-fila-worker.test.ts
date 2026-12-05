// Worker das automações com a Agenda desligada (enforcement on): a tarefa que depende da Agenda é cancelada com o motivo, sem enviar nada
// e sem mexer em agendamento (inclusive a detecção de falta). O que não depende segue. Em shadow/off nada é cancelado.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Cfg = { kind: string; trigger_event: string | null; moduleAllowed: boolean; maquinasAllowed?: boolean; gateError?: boolean; run: Record<string, unknown> };
let cfg: Cfg;
const updates: { table: string; patch: Record<string, unknown>; id: unknown }[] = [];
const gates: unknown[][] = []; // só as consultas ao módulo Agenda
const maquinasGates: unknown[][] = []; // as consultas ao módulo Máquinas (todas as tarefas passam por ela)
const appointmentWrites: unknown[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain = (resolve: () => unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit", "gt", "gte", "lte", "is", "neq"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data: resolve(), error: null });
      c.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
      return c;
    };
    return {
      from: (table: string) => {
        if (table === "automations") return chain(() => ({ kind: cfg.kind, active: true, steps: [{ text: "Oi {primeiro_nome}", delay_minutes: 0 }], survey_id: null, trigger_event: cfg.trigger_event, archived_at: null, channels: ["whatsapp"], stop_when: null }));
        if (table === "automation_runs") return { update: (patch: Record<string, unknown>) => ({ eq: async (_k: string, id: unknown) => { updates.push({ table, patch, id }); return { data: null, error: null }; } }) };
        if (table === "appointments") return { update: (p: unknown) => { appointmentWrites.push(p); return chain(() => null); }, ...chain(() => null) };
        return chain(() => null);
      },
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === "claim_automation_runs") return { data: [cfg.run], error: null };
        if (fn === "module_gate" && args.key === "maquinas") { maquinasGates.push([args.target, args.key, args.context]); return { data: cfg.maquinasAllowed ?? true, error: null }; }
        if (fn === "module_gate") { gates.push([args.target, args.key, args.context]); return cfg.gateError ? { data: null, error: { message: "function module_gate does not exist" } } : { data: cfg.moduleAllowed, error: null }; }
        return { data: null, error: null };
      },
    };
  },
}));
const delivered: unknown[] = [];
vi.mock("@/lib/core", () => ({ deliverToChannel: async (...a: unknown[]) => { delivered.push(a); return { ok: true, externalId: "x" }; }, whyNotDelivered: async () => "x" }));

import { processDueAutomations } from "@/lib/automations";

const run = (over: Record<string, unknown> = {}) => ({ id: "r1", client_id: "c1", automation_id: "a1", contact_id: "ct1", appointment_id: null, conversation_id: null, step: 0, created_at: "2026-10-01T00:00:00Z", channel: null, event_key: null, ...over });
const setup = (kind: string, over: Partial<Cfg> = {}, runOver: Record<string, unknown> = {}) => { cfg = { kind, trigger_event: null, moduleAllowed: false, run: run(runOver), ...over }; };
const cancelled = () => updates.filter((u) => u.patch.status === "cancelado" && u.patch.reason === "modulo_desligado");
beforeEach(() => { updates.length = 0; gates.length = 0; maquinasGates.length = 0; appointmentWrites.length = 0; delivered.length = 0; });

describe("processDueAutomations com a Agenda desligada", () => {
  it("lembrete, confirmação, falta (detecção e reengajamento) e follow-up 'sem agendamento': cancelados com o motivo, sem enviar e sem mexer em agendamento", async () => {
    for (const kind of ["lembrete", "confirmacao", "falta_deteccao", "falta", "lead_sem_agendamento"]) {
      updates.length = 0; gates.length = 0; delivered.length = 0; appointmentWrites.length = 0;
      setup(kind, {}, { appointment_id: kind === "lead_sem_agendamento" ? null : "ag1" });
      const r = await processDueAutomations(5);
      expect(r.skipped, kind).toBe(1);
      expect(cancelled(), kind).toHaveLength(1);
      expect(cancelled()[0].id).toBe("r1");
      expect(delivered, kind).toEqual([]);
      expect(appointmentWrites, kind).toEqual([]);
      expect(gates[0], kind).toEqual(["c1", "agenda", `worker:${kind}`]);
    }
  });

  it("máquina personalizada com gatilho de agendamento é cancelada; com gatilho de conversa encerrada não é tocada pela barreira", async () => {
    setup("personalizada", { trigger_event: "faltou" });
    await processDueAutomations(5);
    expect(cancelled()).toHaveLength(1);
    updates.length = 0; gates.length = 0;
    setup("personalizada", { trigger_event: "conversa_encerrada" });
    await processDueAutomations(5);
    expect(cancelled()).toEqual([]);
    expect(gates).toEqual([]);
  });

  it("tarefa ligada a um agendamento (ex.: NPS por agendamento) é cancelada; NPS de conversa não consulta o módulo", async () => {
    setup("nps", {}, { appointment_id: "ag1" });
    await processDueAutomations(5);
    expect(cancelled()).toHaveLength(1);
    updates.length = 0; gates.length = 0;
    setup("nps", {}, { conversation_id: "cv1" });
    await processDueAutomations(5);
    expect(cancelled()).toEqual([]);
    expect(gates).toEqual([]);
  });

  it("encerramento automático não depende da Agenda: não consulta o módulo nem é cancelado", async () => {
    setup("encerramento", {}, { conversation_id: "cv1" });
    await processDueAutomations(5);
    expect(cancelled()).toEqual([]);
    expect(gates).toEqual([]);
  });

  it("módulo permitido (off, shadow ou ligado): a tarefa segue o caminho de sempre, sem cancelar por módulo", async () => {
    setup("lembrete", { moduleAllowed: true }, { appointment_id: "ag1" });
    await processDueAutomations(5);
    expect(gates).toHaveLength(1);
    expect(cancelled()).toEqual([]);
  });

  it("erro ao decidir o módulo (função ausente, banco fora): não cancela, a tarefa segue", async () => {
    setup("lembrete", { moduleAllowed: false, gateError: true }, { appointment_id: "ag1" });
    await processDueAutomations(5);
    expect(gates).toHaveLength(1);
    expect(cancelled()).toEqual([]);
  });
});

describe("processDueAutomations com as Máquinas desligadas (núcleo do piloto, 03/12/2026)", () => {
  it("qualquer tarefa de máquina é cancelada com o motivo, sem enviar: NPS, follow-up, aniversário, ativos sem passagem e personalizada", async () => {
    for (const kind of ["nps", "lead_sem_agendamento", "aniversario", "ativos_sem_passagem", "personalizada"]) {
      updates.length = 0; gates.length = 0; maquinasGates.length = 0; delivered.length = 0;
      setup(kind, { moduleAllowed: true, maquinasAllowed: false });
      const r = await processDueAutomations(5);
      expect(r.skipped, kind).toBe(1);
      expect(cancelled(), kind).toHaveLength(1);
      expect(delivered, kind).toEqual([]);
      expect(maquinasGates[0], kind).toEqual(["c1", "maquinas", `worker:${kind}`]);
    }
  });
  it("o encerramento por inatividade é das Conversas: segue mesmo com as Máquinas desligadas, sem consultar o módulo", async () => {
    setup("encerramento", { moduleAllowed: true, maquinasAllowed: false });
    await processDueAutomations(5);
    expect(maquinasGates).toHaveLength(0);
    expect(cancelled()).toHaveLength(0);
  });
  it("com as Máquinas ligadas, a consulta acontece e a tarefa segue o caminho de sempre", async () => {
    setup("aniversario", { moduleAllowed: true, maquinasAllowed: true });
    await processDueAutomations(5);
    expect(maquinasGates).toHaveLength(1);
    expect(cancelled()).toHaveLength(0);
  });
});
