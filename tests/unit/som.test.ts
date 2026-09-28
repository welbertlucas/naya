import { describe, expect, it } from "vitest";
import { shouldChime } from "@/lib/alert-sound";

const conv = (o: Partial<{ status: string; assignee: string | null; department_id: string | null }>) => ({ status: "humano", assignee: null, department_id: null, ...o });

describe("som de mensagem nova", () => {
  it("padrão: só conversas com a equipe, minhas ou sem ninguém do meu setor", () => {
    expect(shouldChime("equipe", conv({ assignee: "eu" }), "eu", null)).toBe(true);
    expect(shouldChime("equipe", conv({ assignee: "outra" }), "eu", null)).toBe(false);
    expect(shouldChime("equipe", conv({}), "eu", null)).toBe(true);
    expect(shouldChime("equipe", conv({ department_id: "recepcao" }), "eu", "estetica")).toBe(false);
    expect(shouldChime("equipe", conv({ department_id: "recepcao" }), "eu", "recepcao")).toBe(true);
    expect(shouldChime("equipe", conv({ status: "ia" }), "eu", null)).toBe(false);
  });
  it("todas as mensagens ou desligado", () => {
    expect(shouldChime("todas", conv({ status: "ia", assignee: "outra" }), "eu", null)).toBe(true);
    expect(shouldChime("desligado", conv({ assignee: "eu" }), "eu", null)).toBe(false);
  });
});
