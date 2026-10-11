// machineStopSkip: duas consultas simples (conversas do contato; mensagens recebidas nelas depois do evento) e falha de leitura
// que nunca vira "pode enviar". Banco simulado que registra os filtros usados.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { machineStopSkip } = await import("@/lib/machine-stop");

type Call = { table: string; eq: Record<string, unknown>; inCol?: string; inVals?: unknown[]; gt?: [string, unknown]; neq?: [string, unknown] };
let calls: Call[];
let world: { convs: { id: string }[] | "erro"; msg: { id: number } | null | "erro"; appt: { id: string } | null | "erro"; throws?: boolean };

const db = {
  from: (table: string) => {
    const call: Call = { table, eq: {} };
    calls.push(call);
    const result = () => {
      if (world.throws) throw new Error("conexão caiu");
      if (table === "conversations") return world.convs === "erro" ? { data: null, error: { message: "boom" } } : { data: world.convs, error: null };
      const v = table === "messages" ? world.msg : world.appt;
      return v === "erro" ? { data: null, error: { message: "boom" } } : { data: v, error: null };
    };
    const c: Record<string, unknown> = {};
    c.select = () => c; c.limit = () => c;
    c.eq = (k: string, v: unknown) => { call.eq[k] = v; return c; };
    c.in = (k: string, v: unknown[]) => { call.inCol = k; call.inVals = v; return c; };
    c.gt = (k: string, v: unknown) => { call.gt = [k, v]; return c; };
    c.neq = (k: string, v: unknown) => { call.neq = [k, v]; return c; };
    c.maybeSingle = async () => result();
    c.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => { try { return Promise.resolve(ok(result())); } catch (e) { return bad ? Promise.resolve(bad(e)) : Promise.reject(e); } };
    return c;
  },
} as never;
const run = { client_id: "emp-1", contact_id: "c-1", created_at: "2026-10-01T10:00:00Z" };
beforeEach(() => { calls = []; world = { convs: [{ id: "cv-1" }, { id: "cv-2" }], msg: null, appt: null }; });

describe("machineStopSkip", () => {
  it("sem stop_when: segue sem consultar nada", async () => {
    expect(await machineStopSkip(db, run, null, "compareceu")).toEqual({ kind: "go" });
    expect(await machineStopSkip(db, run, [], "compareceu")).toEqual({ kind: "go" });
    expect(calls).toHaveLength(0);
  });
  it("respondeu: busca as conversas DO CONTATO e as mensagens RECEBIDAS nelas, só depois do evento (created_at da execução)", async () => {
    world.msg = { id: 9 };
    const r = await machineStopSkip(db, run, ["respondeu"], "compareceu");
    expect(r).toMatchObject({ kind: "stop", reason: expect.stringMatching(/respondeu/) });
    expect(calls[0]).toMatchObject({ table: "conversations", eq: { client_id: "emp-1", contact_id: "c-1" } });
    expect(calls[1]).toMatchObject({ table: "messages", eq: { client_id: "emp-1", direction: "in" }, inCol: "conversation_id", inVals: ["cv-1", "cv-2"], gt: ["created_at", run.created_at] });
  });
  it("nenhuma mensagem depois do evento: segue; sem conversas: segue sem consultar mensagens", async () => {
    expect(await machineStopSkip(db, run, ["respondeu"], "compareceu")).toEqual({ kind: "go" });
    calls = []; world.convs = [];
    expect(await machineStopSkip(db, run, ["respondeu"], "compareceu")).toEqual({ kind: "go" });
    expect(calls.map((c) => c.table)).toEqual(["conversations"]);
  });
  it("agendamento_mudou: só em gatilho sem agendamento; ignora cancelados e olha só depois do evento", async () => {
    world.appt = { id: "a-1" };
    expect(await machineStopSkip(db, run, ["agendamento_mudou"], "conversa_encerrada")).toMatchObject({ kind: "stop" });
    expect(calls[0]).toMatchObject({ table: "appointments", eq: { client_id: "emp-1", contact_id: "c-1" }, neq: ["status", "cancelado"], gt: ["created_at", run.created_at] });
    calls = [];
    expect(await machineStopSkip(db, run, ["agendamento_mudou"], "compareceu")).toEqual({ kind: "go" });
    expect(calls).toHaveLength(0); // gatilho de agendamento: vale o triggerStillHolds, sem consulta aqui
  });
  it("falha de leitura NUNCA vira 'pode enviar': conversas, mensagens, agendamentos e exceção", async () => {
    world.convs = "erro";
    expect(await machineStopSkip(db, run, ["respondeu"], "compareceu")).toMatchObject({ kind: "unreadable", error: expect.stringContaining("conversas") });
    world = { convs: [{ id: "cv-1" }], msg: "erro", appt: null };
    expect(await machineStopSkip(db, run, ["respondeu"], "compareceu")).toMatchObject({ kind: "unreadable", error: expect.stringContaining("mensagens") });
    world = { convs: [], msg: null, appt: "erro" };
    expect(await machineStopSkip(db, run, ["agendamento_mudou"], "conversa_encerrada")).toMatchObject({ kind: "unreadable", error: expect.stringContaining("agendamentos") });
    world = { convs: [], msg: null, appt: null, throws: true };
    expect(await machineStopSkip(db, run, ["respondeu"], "compareceu")).toMatchObject({ kind: "unreadable", error: expect.stringContaining("conexão caiu") });
  });
});
