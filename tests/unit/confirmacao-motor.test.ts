// processMessage, especificamente para kind='confirmacao': o payload mandado pro deliverToChannel precisa trazer
// o appointmentId (pro core.ts reconhecer a resposta depois) — lembrete não leva esse payload, por não esperar
// resposta nenhuma. Reaproveita a reconferência de agendamento e o horário permitido, já testados em lembrete.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Config = { active: boolean; appointment: { id: string; starts_at: string } | null; conversation: { id: string } | null; replied: null; runs: unknown[] };
let cfg: Config;
let stepText: string | undefined = "Confirma {hora}?";
const delivered: { conversationId: string; msg: { text: string }; record: unknown }[] = [];
const runUpdates: Record<string, unknown>[] = [];
let sendResult: { ok: true; externalId: string | null } | { ok: false; error: string; reason?: string } = { ok: true, externalId: "evolution:3EB0AAA" };

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const readChain = (data: unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order", "limit", "gt"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data, error: null });
      c.update = () => ({ eq: async () => ({ data: null, error: null }) });
      return c;
    };
    return {
      from: (table: string) => {
        if (table === "automations") return readChain({ kind: "confirmacao", active: cfg.active, steps: [stepText === undefined ? {} : { text: stepText }] });
        if (table === "appointments") return readChain(cfg.appointment);
        if (table === "contacts") return readChain({ opted_out_at: null });
        if (table === "clients") return readChain({ timezone: "America/Sao_Paulo" });
        if (table === "client_settings") return readChain({ quiet_start: "21:00", quiet_end: "08:00", booking_days: [0, 1, 2, 3, 4, 5, 6], booking_open: "00:00", booking_close: "23:59" });
        if (table === "conversations") return readChain(cfg.conversation);
        if (table === "messages") return readChain(cfg.replied);
        if (table === "automation_runs") return { update: (patch: Record<string, unknown>) => { runUpdates.push(patch); return { eq: async () => ({ data: null, error: null }) }; } };
        return readChain(null);
      },
      rpc: async () => ({ data: cfg.runs, error: null }),
    };
  },
}));
vi.mock("@/lib/core", () => ({
  deliverToChannel: async (clientId: string, conversationId: string, msg: { text: string }, record: unknown) => {
    delivered.push({ conversationId, msg, record });
    return sendResult;
  },
}));
vi.mock("@/lib/templates", () => ({ contactVars: async () => new Map([["contato-1", { hora: "10:00", primeiro_nome: "Carla" }]]), renderTemplate: (b: string, v: Record<string, string>) => b.replace(/\{([a-z_]+)\}/g, (w, k) => v[k] ?? w) }));

const { processDueAutomations } = await import("@/lib/automations");

const RUN = { id: "run-1", client_id: "empresa-1", automation_id: "auto-confirmacao", contact_id: "contato-1", appointment_id: "agendamento-1", step: 0, created_at: "2026-10-01T05:00:00Z" };

describe("Motor: confirmação leva o payload que o core precisa pra reconhecer a resposta", () => {
  beforeEach(() => { stepText = "Confirma {hora}?"; runUpdates.length = 0; sendResult = { ok: true, externalId: "evolution:3EB0AAA" }; });
  // Congela "agora" num horário de dia: sem isso, o teste fica refém da hora real de quando a suíte roda (mesma
  // classe de bug já corrigida hoje em booking_holds e nos testes do lembrete).
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T14:00:00-03:00")); });
  afterEach(() => vi.useRealTimers());

  it("manda a mensagem com payload.confirmacao.appointmentId", async () => {
    cfg = { active: true, appointment: { id: "agendamento-1", starts_at: "2026-10-01T16:00:00-03:00" }, conversation: { id: "conv-1" }, replied: null, runs: [RUN] };
    delivered.length = 0;
    const r = await processDueAutomations();
    expect(r.sent).toBe(1);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].record).toEqual({ author: "sistema", payload: { confirmacao: { appointmentId: "agendamento-1" }, origem: "confirmacao" } });
  });

  it("agendamento cancelado nesse meio-tempo: não manda confirmação nenhuma", async () => {
    cfg = { active: true, appointment: null, conversation: { id: "conv-1" }, replied: null, runs: [RUN] };
    delivered.length = 0;
    const r = await processDueAutomations();
    expect(r.sent).toBe(0);
    expect(delivered).toHaveLength(0);
  });

  it("agendamento já começou (motor atrasado o suficiente): não manda confirmação fora de contexto", async () => {
    cfg = { active: true, appointment: { id: "agendamento-1", starts_at: "2026-10-01T13:00:00-03:00" }, conversation: { id: "conv-1" }, replied: null, runs: [RUN] };
    delivered.length = 0;
    const r = await processDueAutomations();
    expect(r.sent).toBe(0);
    expect(r.skipped).toBe(1);
    expect(delivered).toHaveLength(0);
  });

  // Auditoria da execução: o id do canal liga a execução à mensagem (messages.external_id). conversation_id fica de fora de propósito:
  // nas máquinas presas a um agendamento ele moveria a execução para o índice único por conversa (dois agendamentos do mesmo contato colidiriam).
  it("envio bem-sucedido grava provider_id (id do canal) e não grava conversation_id", async () => {
    cfg = { active: true, appointment: { id: "agendamento-1", starts_at: "2026-10-01T16:00:00-03:00" }, conversation: { id: "conv-1" }, replied: null, runs: [RUN] };
    await processDueAutomations();
    const done = runUpdates.find((u) => u.status === "enviado");
    expect(done).toMatchObject({ status: "enviado", provider_id: "evolution:3EB0AAA" });
    expect(done).not.toHaveProperty("conversation_id");
  });

  it("canal que não devolve id: grava provider_id nulo, sem inventar identificador", async () => {
    sendResult = { ok: true, externalId: null };
    cfg = { active: true, appointment: { id: "agendamento-1", starts_at: "2026-10-01T16:00:00-03:00" }, conversation: { id: "conv-1" }, replied: null, runs: [RUN] };
    await processDueAutomations();
    expect(runUpdates.find((u) => u.status === "enviado")).toMatchObject({ provider_id: null });
  });

  it("falha de envio continua registrada como falhou, sem provider_id nem conversation_id", async () => {
    sendResult = { ok: false, error: "gateway recusou" };
    cfg = { active: true, appointment: { id: "agendamento-1", starts_at: "2026-10-01T16:00:00-03:00" }, conversation: { id: "conv-1" }, replied: null, runs: [RUN] };
    const r = await processDueAutomations();
    expect(r.sent).toBe(0);
    const failed = runUpdates.find((u) => u.status === "falhou");
    expect(failed).toMatchObject({ status: "falhou", reason: "gateway recusou" });
    expect(runUpdates.some((u) => "provider_id" in u || "conversation_id" in u)).toBe(false);
    expect(runUpdates.some((u) => u.status === "enviado")).toBe(false);
  });

  // Opções numeradas (1 confirma, 2 reagenda, 3 cancela): o payload só marca "numbered" quando o texto ENVIADO mostra as três opções.
  const NUMERADA = "Olá, {primeiro_nome}! {servico} em {data}, às {hora}.\n\n1. Confirmar agendamento\n2. Reagendar\n3. Cancelar";
  const run1 = (appt: Config["appointment"] = { id: "agendamento-1", starts_at: "2026-10-01T16:00:00-03:00" }) => {
    cfg = { active: true, appointment: appt, conversation: { id: "conv-1" }, replied: null, runs: [RUN] };
    delivered.length = 0;
    return processDueAutomations();
  };

  it("texto com as três opções: o payload leva numbered: true", async () => {
    stepText = NUMERADA;
    await run1();
    expect(delivered[0].record).toEqual({ author: "sistema", payload: { confirmacao: { appointmentId: "agendamento-1", numbered: true }, origem: "confirmacao" } });
    expect(delivered[0].msg.text).toContain("1. Confirmar agendamento\n2. Reagendar\n3. Cancelar");
  });
  it("texto próprio sem as opções: payload só com o agendamento (as respostas por texto seguem valendo)", async () => {
    stepText = "Oi {primeiro_nome}, confirma {hora}? Responda sim ou não.";
    await run1();
    expect(delivered[0].record).toEqual({ author: "sistema", payload: { confirmacao: { appointmentId: "agendamento-1" }, origem: "confirmacao" } });
  });
  it("sem personalização (texto vazio ou o automático antigo): sai o texto padrão com as opções numeradas e o payload numbered", async () => {
    for (const t of [undefined, "", "Oi, {primeiro_nome}! Passando para confirmar seu horário de {servico} hoje às {hora} com {profissional}. Você confirma sua presença?"]) {
      stepText = t;
      const r = await run1({ id: "agendamento-1", starts_at: "2026-10-01T16:00:00-03:00", offerings: { name: "Avaliação de pele" } } as never);
      expect(r.sent).toBe(1);
      expect(delivered[0].msg.text).toContain("Olá, Carla! 💜");
      expect(delivered[0].msg.text).toContain("Seu horário de Avaliação de pele está marcado para 01/10, às 16:00.");
      expect(delivered[0].msg.text).toContain("1. Confirmar agendamento\n2. Reagendar\n3. Cancelar");
      expect(delivered[0].record).toMatchObject({ payload: { confirmacao: { appointmentId: "agendamento-1", numbered: true }, origem: "confirmacao" } });
    }
  });
  it("serviço, data e hora são os do agendamento DESTA execução, não os do próximo agendamento do contato", async () => {
    stepText = "{servico} em {data} às {hora} com {profissional}";
    await run1({ id: "agendamento-1", starts_at: "2026-10-05T09:30:00-03:00", offerings: { name: "Massagem" }, professionals: { name: "Bia" } } as never);
    // contactVars (mock) diz "hora 10:00": a hora vem do agendamento da execução
    expect(delivered[0].msg.text).toBe("Massagem em 05/10 às 09:30 com Bia");
  });
  it("agendamento sem serviço ou profissional cadastrado: usa palavras neutras, nunca 'undefined' nem chave solta", async () => {
    stepText = "{servico} com {profissional} às {hora}";
    await run1();
    expect(delivered[0].msg.text).toBe("seu atendimento com nossa equipe às 16:00");
    expect(delivered[0].msg.text).not.toMatch(/undefined|\{|\}/);
  });
  it("o fuso é o da empresa: 16:00 em São Paulo sai 16:00 mesmo com o servidor em UTC", async () => {
    stepText = "{hora}";
    await run1({ id: "agendamento-1", starts_at: "2026-10-01T19:00:00.000Z" });
    expect(delivered[0].msg.text).toBe("16:00");
  });
});

