// Sugestões da barra "Peça para a Naya": sem agenda na base (a Agenda é um módulo à parte), com as de agenda só para quem usa a Agenda, e cada sugestão cai na intenção certa.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENDA_EXAMPLES, assistantExamples, assistantHelp, assistantPlaceholder, BASE_EXAMPLES } from "@/lib/assistant-examples";
import { parseIntent } from "@/lib/assistant-parse";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const TODAY = "2026-10-28";
const AGENDA_KINDS = ["agenda", "livres", "agendar", "desmarcar", "faltas"];

describe("sugestões de base (sem a Agenda)", () => {
  it("nenhuma cai numa intenção de agenda e nenhuma fala de horário marcado ou agendamento", () => {
    for (const e of BASE_EXAMPLES) {
      expect(AGENDA_KINDS, e).not.toContain(parseIntent(e, TODAY).kind);
      expect(e.toLowerCase(), e).not.toMatch(/agend|livre|marcad|desmarc|falt/);
    }
  });
  it("cada uma cai no que promete", () => {
    const kind = (e: string) => parseIntent(e, TODAY);
    expect(kind("Quem está esperando resposta?").kind).toBe("espera");
    expect(kind("Aniversariantes da semana").kind).toBe("aniversarios");
    expect(kind("Resumo da semana")).toEqual({ kind: "resumo", period: "7d" });
    expect(kind("Resumo do mês")).toEqual({ kind: "resumo", period: "30d" });
    expect(kind("Abrir o Radar")).toEqual({ kind: "abrir", target: "radar" });
    expect(kind("Gerar relatório de marketing")).toEqual({ kind: "relatorio", model: "marketing" });
    expect(kind("Qual o horário de funcionamento?").kind).toBe("pergunta"); // vai para o Cérebro da IA
  });
});

describe("sugestões de agenda", () => {
  it("cada uma cai numa intenção de agenda (e só aparecem para quem usa a Agenda)", () => {
    for (const e of AGENDA_EXAMPLES) expect(AGENDA_KINDS, e).toContain(parseIntent(e, TODAY).kind);
    expect(assistantExamples(false)).toEqual([...BASE_EXAMPLES]);
    expect(assistantExamples(true)).toEqual([...BASE_EXAMPLES, ...AGENDA_EXAMPLES]);
  });
  it("o texto fantasma e a frase de ajuda só falam de agenda quando ela está em uso", () => {
    expect(assistantPlaceholder(false)).toBe("Peça para a Naya: “quem está esperando resposta?”");
    expect(assistantPlaceholder(true)).toContain("agende a Carla");
    expect(assistantHelp(false)).not.toMatch(/agend|livre|falta/i);
    expect(assistantHelp(true)).toMatch(/agendar, desmarcar/);
  });
});

describe("ligação na tela", () => {
  it("o layout só liga a agenda na barra com o módulo liberado e agendamentos existentes", () => {
    const layout = src("src/app/c/[slug]/layout.tsx");
    expect(layout).toContain('!(await isModuleOff(client.id, "agenda", "ui:barra"))');
    expect(layout).toContain('.from("appointments").select("id", { count: "exact", head: true }).eq("client_id", client.id)');
    expect(layout).toContain("placeholder={assistantPlaceholder(agendaOn)}");
    expect(layout).not.toContain("agende a Carla");
  });
  it("a barra usa as sugestões e a ajuda recebidas, sem lista fixa", () => {
    const bar = src("src/components/command-bar.tsx");
    expect(bar).toContain("{examples.map((e) => (");
    expect(bar).toContain('<p className="text-sm text-muted">{help}</p>');
    expect(bar).not.toContain("const EXAMPLES");
    expect(bar).not.toContain("Quem está livre amanhã");
  });
});
