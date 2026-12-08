"use server";

import { redirect } from "next/navigation";
import { getUser, isStaff } from "@/lib/data";
import { applyAgendaReconcile } from "@/lib/module-reconcile-data";
import { futureAgendaImpact } from "@/lib/module-admin-data";
import { checkEnforcementChange, checkToggle, disableWarning, ENFORCEMENT_MODES, isEnforcement, moduleViews, parseValidUntil } from "@/lib/module-admin";
import { parseEnforcement } from "@/lib/module-access";
import { canReconcile } from "@/lib/module-reconcile";
import { isModuleKey, MODULES, type ModuleKey } from "@/lib/modules";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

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

// Reconciliar ao religar: reabre as tarefas que o módulo desligado cancelou e ainda estão no futuro (nada de disparo em atraso).
export async function reconcileModule(slug: string, key: string, form: FormData) {
  const { supabase, clientId, key: k } = await gate(slug, key);
  if (k !== "agenda") return back(slug, "Este módulo não tem reconciliação.");
  const { data: rows } = await supabase.from("client_modules").select("module_key, status, valid_until").eq("client_id", clientId);
  const view = moduleViews(rows ?? []).find((v) => v.key === k)!;
  if (!canReconcile(view)) return back(slug, "Ligue o módulo (e confira o vencimento) antes de reconciliar.");
  if (String(form.get("confirmo")) !== "1") return back(slug, "Confirme para reabrir as tarefas.");
  const user = await getUser();
  let reopened: number;
  try {
    ({ reopened } = await applyAgendaReconcile(clientId, user.id));
  } catch {
    return back(slug, "Não foi possível reconciliar. Tente de novo.");
  }
  back(slug, reopened ? `${reopened} ${plural(reopened, "tarefa reaberta", "tarefas reabertas")} na fila.` : "Nada a reabrir.");
}

// Trocar o modo da regra (off, shadow, on) da empresa. Só 'on' muda o que a empresa vê e pede confirmação. O histórico ("Regra alterada") sai
// do gatilho do banco (migration 20261214000006); sem ela a troca funciona do mesmo jeito, só sem o registro.
export async function setEnforcement(slug: string, form: FormData) {
  if (!(await isStaff())) redirect("/painel?aviso=" + encodeURIComponent("Só a equipe Naya altera a regra de módulos."));
  const to = String(form.get("modo"));
  if (!isEnforcement(to)) return back(slug, "Modo desconhecido.");
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id, module_enforcement").eq("slug", slug).maybeSingle();
  if (!client) redirect("/painel?aviso=" + encodeURIComponent("Empresa não encontrada."));
  const { data: rows } = await supabase.from("client_modules").select("module_key, status, valid_until").eq("client_id", client!.id);
  const check = checkEnforcementChange(parseEnforcement(client!.module_enforcement), to, moduleViews(rows ?? []));
  if (!check.ok) return back(slug, check.reason);
  if (check.needsConfirm && String(form.get("confirmo")) !== "1") {
    return back(slug, check.hides.length ? `Confirme para ligar a regra: vão sumir para a empresa: ${check.hides.join(", ")}.` : "Confirme para ligar a regra.");
  }
  const { data, error } = await supabase.from("clients").update({ module_enforcement: to }).eq("id", client!.id).select("id");
  if (error || !data?.length) return back(slug, "Não foi possível trocar a regra. Tente de novo.");
  back(slug, `Regra em ${ENFORCEMENT_MODES[to].label}.`);
}
