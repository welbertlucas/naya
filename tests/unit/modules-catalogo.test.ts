// Catálogo de módulos comerciais: chaves no formato da coluna do banco, dependências que existem e sem ciclo.
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/lib/profiles";
import { isModuleKey, MODULE_KEY_PATTERN, MODULE_KEYS, MODULES, requiredModules } from "@/lib/modules";

describe("catálogo de módulos", () => {
  it("toda chave segue o formato aceito pelo banco e bate com a chave do registro", () => {
    for (const key of MODULE_KEYS) {
      expect(key).toMatch(MODULE_KEY_PATTERN);
      expect(MODULES[key].key).toBe(key);
      expect(MODULES[key].name.length).toBeGreaterThan(0);
    }
  });
  it("a Agenda existe, não depende de nenhum outro módulo e governa só a permissão 'agenda'", () => {
    expect(MODULE_KEYS).toContain("agenda");
    expect(MODULES.agenda.dependsOn).toEqual([]);
    expect(MODULES.agenda.permissions).toEqual(["agenda"]);
  });
  it("as permissões governadas existem de verdade nos perfis", () => {
    const known = PERMISSIONS.map((p) => p.key as string);
    for (const key of MODULE_KEYS) for (const perm of MODULES[key].permissions) expect(known, `${key} → ${perm}`).toContain(perm);
  });
  it("dependências existem, nenhuma é o próprio módulo e não há ciclo", () => {
    for (const key of MODULE_KEYS) {
      for (const dep of MODULES[key].dependsOn) {
        expect(MODULE_KEYS as readonly string[]).toContain(dep);
        expect(dep).not.toBe(key);
        expect(requiredModules(dep)).not.toContain(key);
      }
    }
  });
  it("isModuleKey só aceita chaves do catálogo", () => {
    expect(isModuleKey("agenda")).toBe(true);
    for (const v of ["", "Agenda", "nps", null, undefined, 1]) expect(isModuleKey(v)).toBe(false);
  });
});
