"use server";

import { redirect } from "next/navigation";
import { isStaff } from "@/lib/data";
import { futureAgendaImpact } from "@/lib/module-admin-data";
import { checkToggle, disableWarning, parseValidUntil } from "@/lib/module-admin";
import { isModuleKey, MODULES, type ModuleKey } from "@/lib/modules";
import { createClient } from "@/lib/supabase/server";

const back = (slug: string, msg: string): never => redirect(`/painel/empresa/${encodeURIComponent(slug)}/modulos?aviso=${encodeURIComponent(msg)}`);

// Só a equipe Naya liga e desliga módulos (o banco também confere, pela RLS de client_modules). O histórico sai do gatilho de auditoria.
async function gate(slug: string, key: string) {
  if (!(await isStaff())) redirect("/painel?aviso=" + encodeURIComponent("Só a equipe Naya altera os módulos."));
  if (!isModuleKey(key)) back(slug, "Módulo desconhecido.");
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) redirect("/painel?aviso=" + encodeURIComponent("Empresa não encontrada."));
  return { supabase, clientId: client!.id as string, key: key as ModuleKey };
}

// Atualiza a linha; se ainda não existe (empresa criada antes do módulo), cria. Update antes de insert para o gatilho de auditoria registrar uma vez só.
async function writeModule(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, key: ModuleKey, patch: { status?: string; valid_until?: string | null }) {
  const { data, error } = await supabase.from("client_modules").update(patch).eq("client_id", clientId).eq("module_key", key).select("module_key");
  if (error) return error;
  if (data?.length) return null;
  const { error: insertError } = await supabase.from("client_modules").insert({ client_id: clientId, module_key: key, ...patch });
  return insertError;
}

export async function setModuleStatus(slug: string, key: string, form: FormData) {
  const { supabase, clientId, key: k } = await gate(slug, key);
  const enable = String(form.get("acao")) === "ligar";
  const { data: rows } = await supabase.from("client_modules").select("module_key, status").eq("client_id", clientId);
  const enabled = new Set((rows ?? []).filter((r) => r.status !== "disabled").map((r) => r.module_key as ModuleKey));
  for (const m of Object.keys(MODULES) as ModuleKey[]) if (!(rows ?? []).some((r) => r.module_key === m)) enabled.add(m); // linha ausente = habilitado
  const check = checkToggle(k, enable, enabled);
  if (!check.ok) return back(slug, check.reason);

  if (!enable) {
    const impact = k === "agenda" ? await futureAgendaImpact(clientId) : { futureAppointments: 0, queuedTasks: 0 };
    const warning = disableWarning(impact.futureAppointments, impact.queuedTasks);
    if (warning && String(form.get("confirmo")) !== "1") return back(slug, `Confirme para desligar: ${warning}`);
  }
  for (const target of [k, ...check.cascade]) {
    const error = await writeModule(supabase, clientId, target, { status: enable ? "enabled" : "disabled" });
    if (error) return back(slug, "Não foi possível salvar. Tente de novo.");
  }
  back(slug, `${MODULES[k].name} ${enable ? "ligado" : "desligado"}${check.cascade.length ? ` (junto: ${check.cascade.map((c) => MODULES[c].name).join(", ")})` : ""}.`);
}

export async function setModuleValidity(slug: string, key: string, form: FormData) {
  const { supabase, clientId, key: k } = await gate(slug, key);
  const parsed = parseValidUntil(String(form.get("vence_em") ?? ""));
  if (!parsed.ok) return back(slug, "Data de vencimento inválida. Use o calendário.");
  const error = await writeModule(supabase, clientId, k, { valid_until: parsed.value });
  if (error) return back(slug, "Não foi possível salvar. Tente de novo.");
  back(slug, parsed.value ? "Vencimento salvo." : "Vencimento removido.");
}
