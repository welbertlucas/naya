// Máquinas e Radar com a Agenda desligada (docs/DESENHO_RADAR_CAMPANHAS.md, decisões M6 e M7): o que some da tela, o que fica com aviso e o que a ação recusa.
// Regras puras e conferência do código das telas (sem banco).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EMAIL_MACHINE_MODELS } from "@/lib/email-marketing-rules";
import { AGENDA_SYSTEM_KINDS, MACHINE_MODELS, MACHINE_TRIGGERS, isAgendaTrigger, machineNeedsAgenda, modelsFor, triggersFor } from "@/lib/maquinas-rules";
import { conditionsNeedAgenda } from "@/lib/radar";
import { AGENDA_PURPOSES, AGENDA_VARIABLES, templateNeedsAgenda, VARIABLES, variablesFor } from "@/lib/templates";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const AGENDA_TRIGGERS = ["agendamento_criado", "compareceu", "faltou", "cancelou"];

describe("M6: regras das máquinas", () => {
  it("gatilhos de agendamento: os mesmos que o banco cancela (automation_runs_module_guard)", () => {
    expect(Object.keys(MACHINE_TRIGGERS).filter(isAgendaTrigger).sort()).toEqual([...AGENDA_TRIGGERS].sort());
    const guard = src("supabase/migrations/20261214000005_modulos_guarda_automation_runs.sql");
    expect(guard).toContain("ev in ('agendamento_criado', 'compareceu', 'faltou', 'cancelou')");
    for (const k of AGENDA_SYSTEM_KINDS) expect(guard, k).toContain(`'${k}'`);
  });
  it("sem a Agenda, os gatilhos de agendamento somem, menos o da própria máquina na edição", () => {
    expect(triggersFor(true)).toEqual(["conversa_encerrada", "aniversario"]);
    expect(triggersFor(true, "faltou")).toEqual(["faltou", "conversa_encerrada", "aniversario"]);
    expect(triggersFor(false)).toEqual(Object.keys(MACHINE_TRIGGERS));
  });
  it("sem a Agenda, os modelos de agendamento somem; o de aniversário fica", () => {
    expect(modelsFor(true).map((m) => m.key)).toEqual(["aniversario"]);
    expect(modelsFor(false)).toBe(MACHINE_MODELS);
  });
  it("precisam da Agenda: confirmação, lembrete, follow-up sem agendamento, detecção de falta e máquinas com gatilho de agendamento", () => {
    for (const kind of ["confirmacao", "lembrete", "lead_sem_agendamento", "falta_deteccao"]) expect(machineNeedsAgenda({ kind }), kind).toBe(true);
    for (const kind of ["encerramento", "nps", "email_marketing", "cobranca_evo"]) expect(machineNeedsAgenda({ kind }), kind).toBe(false);
    expect(machineNeedsAgenda({ kind: "personalizada", trigger_event: "faltou" })).toBe(true);
    expect(machineNeedsAgenda({ kind: "personalizada", trigger_event: "aniversario" })).toBe(false);
  });
});

describe("M6: telas e ações das máquinas", () => {
  it("quadro: some o que precisa da Agenda, a conta só vê o que aparece, a personalizada fica sem botão e com aviso", () => {
    const page = src("src/app/c/[slug]/maquinas/page.tsx");
    expect(page).toContain('isModuleOff(client.id, "agenda", "ui:maquinas")');
    expect(page).toContain("if (!visibleKind(kind)) return null;");
    expect(page).toContain("systemShown: BOARD_ORDER.filter(visibleKind).length"); // a conta só vê o que aparece (inclui o contador do topo)
    expect(page).toContain('toggle: c.archived_at || blocked(c) ? undefined : "system"');
    expect(page).toContain('"precisa da Agenda"');
    expect(page).toContain("modelsFor(agendaOff)");
  });
  it("ligar, criar e trocar para gatilho de agendamento são recusados no servidor sem a Agenda; desligar continua", () => {
    const actions = src("src/app/c/[slug]/maquinas/actions.ts");
    expect(actions).toContain('if (active && machineNeedsAgenda(automation) && (await isModuleOff(client.id, "agenda", "action:maquinas"))) done(client.slug, AGENDA_OFF_MESSAGE, back);');
    expect(actions).toContain('if (isAgendaTrigger(v.trigger) && (await isModuleOff(client.id, "agenda", "action:maquinas")))');
    expect(actions).toContain('if (v.trigger !== current.trigger_event && isAgendaTrigger(v.trigger) && (await isModuleOff(client.id, "agenda", "action:maquinas")))');
  });
  it("as páginas de uma máquina avisam e escondem o Ligar; o formulário recebe a regra; Conversas esconde a confirmação", () => {
    expect(src("src/app/c/[slug]/maquinas/[id]/page.tsx")).toContain("actions={always || blocked ? undefined : (");
    const custom = src("src/app/c/[slug]/maquinas/[id]/custom.tsx");
    expect(custom).toContain("{!blocked && <form action={toggleAutomation}>");
    expect(custom).toContain("agendaOff={agendaOff}");
    expect(src("src/app/c/[slug]/maquinas/nova/evento/page.tsx")).toContain("agendaOff={agendaOff}");
    expect(src("src/components/machine-form.tsx")).toContain("triggersFor(agendaOff, value.id ? value.trigger : null)");
    expect(src("src/app/c/[slug]/configuracoes/conversas/page.tsx")).toContain("{confirmacao && !agendaOff && (");
  });
});

describe("M7: Radar, campanha e máquina de e-mail", () => {
  it("variáveis e finalidades de atendimento somem dos modelos sem a Agenda", () => {
    expect(variablesFor(true).map((v) => v.key).filter((k) => AGENDA_VARIABLES.includes(k))).toEqual([]);
    expect(variablesFor(false)).toBe(VARIABLES);
    expect(AGENDA_PURPOSES).toEqual(["confirmacao", "lembrete", "pos_atendimento"]);
  });
  it("modelo que usa variável ou finalidade de atendimento precisa da Agenda", () => {
    expect(templateNeedsAgenda({ purpose: "lembrete", body: "Oi {primeiro_nome}" })).toBe(true);
    expect(templateNeedsAgenda({ purpose: "geral", body: "Seu horário é às {hora}" })).toBe(true);
    expect(templateNeedsAgenda({ purpose: "aniversario", body: "Feliz aniversário, {primeiro_nome}!" })).toBe(false);
  });
  it("filtro com comparecimento, visitas ou a etapa Agendados precisa da Agenda; o modelo de e-mail 'Quem sumiu' também", () => {
    expect(conditionsNeedAgenda({ days_since_attendance_gte: 30 })).toBe(true);
    expect(conditionsNeedAgenda({ visits_gte: 1 })).toBe(true);
    expect(conditionsNeedAgenda({ pipeline_stage_in: ["novo", "agendado"] })).toBe(true);
    expect(conditionsNeedAgenda({ days_to_birthday_lte: 7, tags_any: ["vip"] })).toBe(false);
    expect(EMAIL_MACHINE_MODELS.filter((m) => conditionsNeedAgenda(m.filters)).map((m) => m.key)).toEqual(["sumidos"]);
  });
  it("Radar: as listas só oferecem modelos sem Agenda; Modelos (agora em Marketing Digital) avisa; filtro salvo avisa", () => {
    const radar = src("src/app/c/[slug]/radar/page.tsx");
    expect(radar).toContain("templates={sendable}");
    expect(radar).toContain("const vars = variablesFor(agendaOff)");
    expect(src("src/components/whatsapp-templates.tsx")).toContain("Precisa da Agenda, que está desligada");
    expect(src("src/app/c/[slug]/campanhas/modelos/page.tsx")).toContain("variablesFor(agendaOff)");
    expect(radar).toContain("Usa condições da Agenda, que está desligada");
  });
  it("campanha: as listas seguem a Agenda (o público novo é montado no Radar, R1); máquina de e-mail também", () => {
    const camp = src("src/app/c/[slug]/campanhas/criador/[id]/page.tsx");
    expect(camp).toContain("const SMART_LISTS = smartListsFor(agendaOff);");
    expect(src("src/app/c/[slug]/radar/page.tsx")).toContain("pipelineFor(agendaOff)");
    // M2: a máquina de e-mail escolhe o público do Radar; sem a Agenda, só as listas que não dependem dela.
    expect(src("src/app/c/[slug]/maquinas/email-marketing/nova/page.tsx")).toContain("lists={smartListsFor(agendaOff)}");
    expect(src("src/app/c/[slug]/maquinas/email-marketing/[id]/page.tsx")).toContain("lists={smartListsFor(agendaOff)}");
  });
});
