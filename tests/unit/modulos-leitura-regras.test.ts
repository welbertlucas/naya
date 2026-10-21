// Camada de leitura dos módulos: o que fica escondido. Só 'on' bloqueia; 'off' e 'shadow' deixam tudo como está.
import { describe, expect, it } from "vitest";
import { applyModulePerms, blockedModules, blockedPermissions, isModuleBlocked, OPEN_ACCESS, parseEnforcement, type ModuleAccess } from "@/lib/module-access";
import { hasAny } from "@/lib/nav-areas";
import { PERMISSIONS } from "@/lib/profiles";

const all = PERMISSIONS.map((p) => p.key);
const access = (enforcement: ModuleAccess["enforcement"], disabled: ModuleAccess["disabled"] = ["agenda"]): ModuleAccess => ({ enforcement, disabled });

describe("parseEnforcement", () => {
  it("só 'on' e 'shadow' valem; qualquer outra coisa (coluna ausente, valor estranho) é 'off'", () => {
    expect(parseEnforcement("on")).toBe("on");
    expect(parseEnforcement("shadow")).toBe("shadow");
    for (const v of ["off", "", "ON", null, undefined, 1, {}]) expect(parseEnforcement(v)).toBe("off");
  });
});

describe("blockedModules", () => {
  it("só em 'on' o módulo desligado bloqueia", () => {
    expect(blockedModules(access("on"))).toEqual(["agenda"]);
    expect(blockedModules(access("shadow"))).toEqual([]);
    expect(blockedModules(access("off"))).toEqual([]);
    expect(blockedModules(OPEN_ACCESS)).toEqual([]);
    expect(isModuleBlocked(access("on"), "agenda")).toBe(true);
    expect(isModuleBlocked(access("shadow"), "agenda")).toBe(false);
  });
  it("módulo desconhecido pelo código é ignorado", () => {
    expect(blockedModules({ enforcement: "on", disabled: ["agenda", "nps" as never] })).toEqual(["agenda"]);
  });
  it("permissões bloqueadas vêm do catálogo", () => {
    expect(blockedPermissions(access("on"))).toEqual(["agenda"]);
    expect(blockedPermissions(access("shadow"))).toEqual([]);
  });
});

describe("applyModulePerms", () => {
  it("sem módulo bloqueado devolve a MESMA lista (nada muda em 'off', em 'shadow' nem com módulo ligado)", () => {
    const perms = ["*"];
    expect(applyModulePerms(perms, OPEN_ACCESS)).toBe(perms);
    expect(applyModulePerms(perms, access("shadow"))).toBe(perms);
    expect(applyModulePerms(perms, access("on", []))).toBe(perms);
  });
  it("dono e equipe Naya ('*') perdem só a Agenda: a lista vira todas as permissões menos as bloqueadas", () => {
    const out = applyModulePerms(["*"], access("on"));
    expect(out).not.toContain("*");
    expect(out).not.toContain("agenda");
    expect(out.sort()).toEqual(all.filter((p) => p !== "agenda").sort());
    // As checagens de tela (`includes("*") || includes(x)`) seguem funcionando para tudo que não é Agenda.
    const can = (p: string) => out.includes("*") || out.includes(p);
    expect(can("agenda")).toBe(false);
    for (const p of all.filter((x) => x !== "agenda")) expect(can(p), p).toBe(true);
  });
  it("perfil com lista explícita perde só a permissão do módulo", () => {
    expect(applyModulePerms(["conversas", "agenda", "clientes"], access("on"))).toEqual(["conversas", "clientes"]);
    expect(applyModulePerms(["conversas"], access("on"))).toEqual(["conversas"]);
  });
  it("o item de menu da Agenda some e os demais continuam (mesma checagem do menu lateral)", () => {
    const owner = applyModulePerms(["*"], access("on"));
    expect(hasAny(owner, "agenda")).toBe(false);
    expect(hasAny(owner, ["agenda", "conversas"])).toBe(true);
    expect(hasAny(owner, "conversas")).toBe(true);
    expect(hasAny(["*"], "agenda")).toBe(true);
  });
  it("não altera a lista original", () => {
    const perms = ["conversas", "agenda"];
    applyModulePerms(perms, access("on"));
    expect(perms).toEqual(["conversas", "agenda"]);
  });
});
