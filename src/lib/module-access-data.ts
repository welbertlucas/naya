import "server-only";
import { after } from "next/server";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isModuleKey, MODULES, type ModuleKey } from "@/lib/modules";
import { blockedPermissions, isModuleBlocked, OPEN_ACCESS, parseEnforcement, platformAccess, platformOff, type ModuleAccess } from "@/lib/module-access";

// Leitura do estado dos módulos da empresa, com a sessão de quem está logado (a RLS só devolve a própria empresa).
// TOLERANTE de propósito: antes de a migração 20261214000004 ser aplicada a coluna e a função não existem, e qualquer erro de leitura
// devolve "sem restrição" em vez de derrubar o menu. Nesta camada (tela e ações) abrir é o lado seguro; o banco fecha numa etapa seguinte.
// Em toda leitura, o desligamento da plataforma (modules.ts, PLATFORM_OFF) vale por cima do que está no banco.
export const getModuleAccess = cache(async (clientId: string): Promise<ModuleAccess> => platformAccess(await readModuleAccess(clientId)));
async function readModuleAccess(clientId: string): Promise<ModuleAccess> {
  try {
    const supabase = await createClient();
    const { data: row, error } = await supabase.from("clients").select("module_enforcement").eq("id", clientId).maybeSingle();
    if (error || !row) return OPEN_ACCESS;
    const enforcement = parseEnforcement(row.module_enforcement);
    if (enforcement === "off") return OPEN_ACCESS;
    const { data, error: listError } = await supabase.rpc("disabled_modules", { target: clientId });
    if (listError) {
      console.error("[modulos] não foi possível ler os módulos desligados; seguindo sem restrição", listError.message);
      return { enforcement, disabled: [] };
    }
    return { enforcement, disabled: ((data as string[] | null) ?? []).filter(isModuleKey) };
  } catch (e) {
    console.error("[modulos] erro ao ler o estado dos módulos; seguindo sem restrição", e instanceof Error ? e.message : e);
    return OPEN_ACCESS;
  }
}

// Igual, para código SEM sessão de usuário (conector MCP): lê com a chave do servidor, direto das tabelas. Mesma tolerância.
export async function getModuleAccessAdmin(clientId: string): Promise<ModuleAccess> {
  return platformAccess(await readModuleAccessAdmin(clientId));
}
async function readModuleAccessAdmin(clientId: string): Promise<ModuleAccess> {
  try {
    const admin = createAdminClient();
    const { data: row, error } = await admin.from("clients").select("module_enforcement").eq("id", clientId).maybeSingle();
    if (error || !row) return OPEN_ACCESS;
    const enforcement = parseEnforcement(row.module_enforcement);
    if (enforcement === "off") return OPEN_ACCESS;
    const { data: rows, error: listError } = await admin.from("client_modules").select("module_key, status, valid_until").eq("client_id", clientId);
    if (listError) return { enforcement, disabled: [] };
    const now = Date.now();
    const disabled = (rows ?? [])
      .filter((r) => r.status === "disabled" || (r.valid_until && Date.parse(String(r.valid_until)) <= now))
      .map((r) => String(r.module_key))
      .filter(isModuleKey);
    return { enforcement, disabled };
  } catch {
    return OPEN_ACCESS;
  }
}

// Bloqueio hipotético em 'shadow': grava no histórico (no máximo 1 por empresa, módulo e contexto por hora), fora do caminho da resposta.
// "keys" já vêm filtradas pelo chamador; só chama o banco em 'shadow' com módulo desligado.
export function noteShadow(clientId: string, access: ModuleAccess, context: string, only?: ModuleKey[]) {
  if (access.enforcement !== "shadow") return;
  const keys = access.disabled.filter((k) => !only || only.includes(k));
  if (!keys.length) return;
  try { after(() => reportShadow(clientId, keys, context)); } catch { /* fora de uma requisição (ex.: teste): sem registro */ }
}

async function reportShadow(clientId: string, keys: ModuleKey[], context: string) {
  try {
    const admin = createAdminClient();
    for (const key of keys) await admin.rpc("module_gate", { target: clientId, key, context });
  } catch { /* o registro é só observabilidade */ }
}

// Permissões que o módulo bloqueado tira desta empresa (para quem tem sessão). Em 'shadow' devolve vazio e registra.
export async function moduleBlockedPerms(clientId: string, context: string): Promise<string[]> {
  const access = await getModuleAccess(clientId);
  noteShadow(clientId, access, context);
  return blockedPermissions(access);
}

// A permissão `perm` está bloqueada por módulo desligado nesta empresa? (ações e rotas com sessão). Em 'shadow' registra e devolve false.
export async function permBlockedByModule(clientId: string, perm: string, context: string): Promise<boolean> {
  const access = await getModuleAccess(clientId);
  noteShadow(clientId, access, context, (Object.keys(MODULES) as ModuleKey[]).filter((k) => MODULES[k].permissions.includes(perm)));
  return blockedPermissions(access).includes(perm);
}

// O módulo está desligado para esta empresa (telas com sessão: esconder cartões, colunas e listas dele)? Em 'shadow' registra e devolve false.
export async function isModuleOff(clientId: string, key: ModuleKey, context: string): Promise<boolean> {
  const access = await getModuleAccess(clientId);
  noteShadow(clientId, access, context, [key]);
  return isModuleBlocked(access, key);
}

// Decisão para código de servidor sem sessão (página pública, webhook, IA): o módulo vale para esta empresa?
// Usa module_gate (service_role): 'off' e 'shadow' liberam, 'shadow' registra, 'on' bloqueia módulo desligado ou vencido.
// Qualquer erro libera (mesma regra de tolerância acima).
export async function moduleAllowed(clientId: string, key: ModuleKey, context: string): Promise<boolean> {
  if (platformOff(key)) return false; // desligado na plataforma inteira (modules.ts): não consulta o banco
  try {
    const { data, error } = await createAdminClient().rpc("module_gate", { target: clientId, key, context });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}
