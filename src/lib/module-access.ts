// Regras puras de módulos comerciais na camada de leitura (menu, busca, sino e páginas). Sem acesso a banco: quem lê o estado é
// module-access-data.ts. Aqui só se decide o que fica escondido.
//
// O que vale: acesso efetivo = membro + permissão da área + módulo habilitado. Só `enforcement = 'on'` bloqueia; 'off' e 'shadow'
// deixam tudo como está ('shadow' apenas registra o bloqueio hipotético, no servidor).
import { PERMISSIONS } from "@/lib/profiles";
import { isModuleKey, MODULES, PLATFORM_OFF, type ModuleKey } from "@/lib/modules";

// Texto único para quando uma ação ou página é negada por causa do módulo (e não do perfil da pessoa).
export const MODULE_OFF_MESSAGE = "Este módulo não está ativo para a sua empresa. Para ativar, fale com a equipe Naya.";

export type Enforcement = "off" | "shadow" | "on";
export type ModuleAccess = { enforcement: Enforcement; disabled: ModuleKey[] };

// Sem restrição nenhuma: é o que vale quando o estado não pode ser lido (migração ainda não aplicada, erro de leitura).
export const OPEN_ACCESS: ModuleAccess = { enforcement: "off", disabled: [] };

// Aplica o desligamento da plataforma (modules.ts, PLATFORM_OFF) ao estado lido do banco: os módulos dessa lista ficam bloqueados para
// toda empresa, como se estivessem desligados com enforcement 'on'. Sem nada na lista, devolve o MESMO estado.
export function platformAccess(access: ModuleAccess, off: readonly ModuleKey[] = PLATFORM_OFF): ModuleAccess {
  if (!off.length) return access;
  return { enforcement: "on", disabled: [...new Set([...off, ...blockedModules(access)])] };
}
export const platformOff = (key: ModuleKey, off: readonly ModuleKey[] = PLATFORM_OFF) => off.includes(key);

export const parseEnforcement = (value: unknown): Enforcement => (value === "on" || value === "shadow" ? value : "off");

// Módulos que bloqueiam de verdade (só em 'on'); ignora chaves que o código não conhece.
export function blockedModules(access: ModuleAccess): ModuleKey[] {
  return access.enforcement === "on" ? access.disabled.filter(isModuleKey) : [];
}

export const isModuleBlocked = (access: ModuleAccess, key: ModuleKey) => blockedModules(access).includes(key);

// Permissões de usuário que deixam de valer porque o módulo que as governa está bloqueado.
export function blockedPermissions(access: ModuleAccess): string[] {
  return [...new Set(blockedModules(access).flatMap((key) => MODULES[key].permissions))];
}

// Tira das permissões da pessoa as que pertencem a módulo bloqueado. O curinga "*" (dono e equipe Naya) vira a lista completa menos as bloqueadas,
// para que todo `perms.includes("*") || perms.includes(x)` do menu e das telas continue valendo sem mudar. Sem módulo bloqueado devolve a MESMA lista.
export function applyModulePerms(perms: string[], access: ModuleAccess): string[] {
  const blocked = blockedPermissions(access);
  if (!blocked.length) return perms;
  const base = perms.includes("*") ? PERMISSIONS.map((p) => p.key) : perms;
  return base.filter((p) => !blocked.includes(p));
}
