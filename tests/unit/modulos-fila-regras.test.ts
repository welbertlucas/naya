// Quais tarefas dependem do módulo Agenda (espelha o gatilho automation_runs_module_guard do banco).
import { describe, expect, it } from "vitest";
import { AGENDA_SYSTEM_KINDS, automationNeedsAgenda, MACHINE_TRIGGERS, MODULE_OFF_RUN_REASON } from "@/lib/maquinas-rules";

const none = { appointment_id: null };
describe("automationNeedsAgenda", () => {
  it("máquinas de sistema da Agenda dependem, mesmo sem agendamento vinculado (inclui o follow-up 'sem agendamento')", () => {
    for (const kind of ["confirmacao", "lembrete", "falta", "falta_deteccao", "lead_sem_agendamento"]) expect(automationNeedsAgenda({ kind }, none), kind).toBe(true);
    expect([...AGENDA_SYSTEM_KINDS].sort()).toEqual(["confirmacao", "falta", "falta_deteccao", "lead_sem_agendamento", "lembrete"]);
  });
  it("qualquer tarefa ligada a um agendamento depende (NPS por agendamento, por exemplo)", () => {
    expect(automationNeedsAgenda({ kind: "nps" }, { appointment_id: "ag-1" })).toBe(true);
    expect(automationNeedsAgenda({ kind: "personalizada", trigger_event: "conversa_encerrada" }, { appointment_id: "ag-1" })).toBe(true);
  });
  it("máquina personalizada: gatilhos de agendamento dependem; de conversa e aniversário, não", () => {
    for (const ev of Object.keys(MACHINE_TRIGGERS)) {
      const expected = MACHINE_TRIGGERS[ev as keyof typeof MACHINE_TRIGGERS].source === "agendamento";
      expect(automationNeedsAgenda({ kind: "personalizada", trigger_event: ev }, none), ev).toBe(expected);
    }
    for (const ev of ["agendamento_criado", "compareceu", "faltou", "cancelou"]) expect(automationNeedsAgenda({ kind: "personalizada", trigger_event: ev }, none)).toBe(true);
    for (const ev of ["conversa_encerrada", "aniversario"]) expect(automationNeedsAgenda({ kind: "personalizada", trigger_event: ev }, none)).toBe(false);
  });
  it("encerramento, NPS de conversa e e-mail marketing não dependem; gatilho desconhecido ou nulo também não", () => {
    for (const kind of ["encerramento", "nps", "email_marketing", "reativacao"]) expect(automationNeedsAgenda({ kind }, none), kind).toBe(false);
    expect(automationNeedsAgenda({ kind: "personalizada", trigger_event: null }, none)).toBe(false);
    expect(automationNeedsAgenda({ kind: "personalizada", trigger_event: "inventado" }, none)).toBe(false);
  });
  it("o motivo gravado é o mesmo do banco", () => {
    expect(MODULE_OFF_RUN_REASON).toBe("modulo_desligado");
  });
});
