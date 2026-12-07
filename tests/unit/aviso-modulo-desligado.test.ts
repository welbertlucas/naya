// Tela de módulo desligado: quem não entra porque o MÓDULO está desligado (na plataforma ou na empresa) deve ver
// "Este módulo não está ativo…", e não "O seu perfil não tem acesso… peça ao dono", que confundia o próprio dono
// (achado em 07/12/2026 nas telas Máquinas e Radar). Guarda: toda tela que barra por permissão de um módulo
// passa o moduleOff calculado pela permissão.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MODULES } from "@/lib/modules";

const MODULE_PERMS = new Set(Object.values(MODULES).flatMap((m) => m.permissions));
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : []; });

describe("aviso de módulo desligado", () => {
  const gates = files("src/app/c/[slug]").flatMap((f) =>
    readFileSync(f, "utf8").split("\n").filter((l) => l.includes("<NoAccess")).map((line) => ({ f, line })));

  it("encontra as telas barradas por permissão de módulo (a guarda não está vazia)", () => {
    const moduleGates = gates.filter(({ line }) => [...MODULE_PERMS].some((p) => line.includes(`"${p}"`)));
    expect(moduleGates.length).toBeGreaterThanOrEqual(25);
  });

  it("toda tela barrada por permissão de módulo diz quando o módulo está desligado", () => {
    const missing = gates
      .filter(({ line }) => [...MODULE_PERMS].some((p) => line.includes(`"${p}"`)) || /canModels|canAnswers/.test(line))
      .filter(({ line }) => !line.includes("moduleOff"))
      .filter(({ f }) => !/isModuleBlocked\(.*<NoAccess [^>]*moduleOff \/>/.test(readFileSync(f, "utf8"))) // tela que confere o módulo antes (ex.: Agenda)
      .map(({ f, line }) => `${f}: ${line.trim()}`);
    expect(missing).toEqual([]);
  });

  it("o aviso usa a mesma permissão que barrou a tela", () => {
    for (const { f, line } of gates.filter(({ line }) => line.includes("permBlockedByModule"))) {
      const barred = line.match(/hasPerm\((?:[^()]|\([^()]*\))*?"(\w+)"\)/)?.[1];
      const told = line.match(/permBlockedByModule\(client\.id, "(\w+)"/)?.[1];
      if (barred) expect(told, f).toBe(barred);
      expect(MODULE_PERMS.has(told!), f).toBe(true);
    }
  });
});
