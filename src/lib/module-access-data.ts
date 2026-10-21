import "server-only";
import { after } from "next/server";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isModuleKey, type ModuleKey } from "@/lib/modules";
import { OPEN_ACCESS, parseEnforcement, type ModuleAccess } from "@/lib/module-access";

// Leitura do estado dos módulos da empresa, com a sessão de quem está logado (a RLS só devolve a própria empresa).
// TOLERANTE de propósito: antes de a migração 20261214000004 ser aplicada a coluna e a função não existem, e qualquer erro de leitura
// devolve "sem restrição" em vez de derrubar o menu. Nesta camada (só tela) abrir é o lado seguro; o banco e as ações fecham nas etapas seguintes.
export const getModuleAccess = cache(async (clientId: string): Promise<ModuleAccess> => {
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
    const disabled = ((data as string[] | null) ?? []).filter(isModuleKey);
    if (enforcement === "shadow" && disabled.length) {
      // Bloqueio hipotético: grava no histórico (no máximo 1 por empresa, módulo e contexto por hora) sem atrasar nem alterar a resposta.
      try { after(() => reportShadow(clientId, disabled, "ui:menu")); } catch { /* fora de uma requisição (ex.: teste): sem registro */ }
    }
    return { enforcement, disabled };
  } catch (e) {
    console.error("[modulos] erro ao ler o estado dos módulos; seguindo sem restrição", e instanceof Error ? e.message : e);
    return OPEN_ACCESS;
  }
});

async function reportShadow(clientId: string, keys: ModuleKey[], context: string) {
  try {
    const admin = createAdminClient();
    for (const key of keys) await admin.rpc("module_gate", { target: clientId, key, context });
  } catch { /* o registro é só observabilidade */ }
}

// Decisão para código de servidor sem sessão (página pública, webhook, IA): o módulo vale para esta empresa?
// Usa module_gate (service_role): 'off' e 'shadow' liberam, 'shadow' registra, 'on' bloqueia módulo desligado ou vencido.
// Qualquer erro libera (mesma regra de tolerância acima).
export async function moduleAllowed(clientId: string, key: ModuleKey, context: string): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient().rpc("module_gate", { target: clientId, key, context });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}
