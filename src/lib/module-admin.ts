// Regras puras do interruptor de módulos no Painel Naya (sem banco): o que cada módulo mostra, o que ligar/desligar exige e como ler o vencimento.
import { MODULES, MODULE_KEYS, requiredModules, type ModuleKey } from "@/lib/modules";
import type { Enforcement } from "@/lib/module-access";
import { plural } from "@/lib/format";

export type ModuleRow = { module_key: string; status: string; valid_until: string | null };
export type ModuleStatus = "enabled" | "disabled";
export type ModuleView = {
  key: ModuleKey; name: string; description: string;
  status: ModuleStatus; validUntil: string | null; expired: boolean;
  // O que a empresa realmente vê quando a regra está valendo (enforcement = on).
  effective: "ativo" | "desligado" | "vencido";
};

// Linha ausente = habilitado (mesma regra do banco).
export function moduleViews(rows: ModuleRow[], now = Date.now()): ModuleView[] {
  return MODULE_KEYS.map((key) => {
    const row = rows.find((r) => r.module_key === key);
    const status: ModuleStatus = row?.status === "disabled" ? "disabled" : "enabled";
    const validUntil = row?.valid_until ?? null;
    const expired = validUntil !== null && Date.parse(validUntil) <= now;
    return { key, name: MODULES[key].name, description: MODULES[key].description, status, validUntil, expired, effective: status === "disabled" ? "desligado" : expired ? "vencido" : "ativo" };
  });
}

export type ToggleCheck = { ok: true; cascade: ModuleKey[] } | { ok: false; reason: string };

// Ligar exige os módulos de que ele depende ligados; desligar leva junto (em cascata) os que dependem dele e estão ligados.
export function checkToggle(key: ModuleKey, enable: boolean, enabled: ReadonlySet<ModuleKey>): ToggleCheck {
  if (enable) {
    const missing = requiredModules(key).filter((k) => !enabled.has(k));
    return missing.length
      ? { ok: false, reason: `Para ligar ${MODULES[key].name}, ligue antes: ${missing.map((k) => MODULES[k].name).join(", ")}.` }
      : { ok: true, cascade: [] };
  }
  const dependents = MODULE_KEYS.filter((k) => k !== key && enabled.has(k) && requiredModules(k).includes(key));
  return { ok: true, cascade: dependents };
}

// "2026-12-31" → fim desse dia em Brasília (o módulo vale durante todo o último dia). Vazio = sem vencimento.
export function parseValidUntil(raw: string): { ok: true; value: string | null } | { ok: false } {
  const s = raw.trim();
  if (!s) return { ok: true, value: null };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return { ok: false };
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return { ok: false };
  return { ok: true, value: `${s}T23:59:59-03:00` };
}

// O inverso de parseValidUntil, para preencher o campo de data: o dia em Brasília (e não em UTC, que já é o dia seguinte às 21h).
export function validUntilDay(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? "" : new Date(ms).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }); // sv-SE = AAAA-MM-DD
}

export const EVENT_LABEL: Record<string, string> = {
  disabled: "Desligado", enabled: "Ligado", validity_changed: "Vencimento alterado", shadow_block: "Bloqueio simulado (shadow)", reconciled: "Reconciliado", enforcement_changed: "Regra alterada",
};

// Aviso ao desligar: o que acontece com o que já existe (os agendamentos ficam; só as tarefas automáticas param).
export function disableWarning(futureAppointments: number, queuedTasks: number): string | null {
  if (!futureAppointments && !queuedTasks) return null;
  const parts = [];
  if (futureAppointments) parts.push(`${futureAppointments} ${plural(futureAppointments, "agendamento futuro continua marcado", "agendamentos futuros continuam marcados")}, mas ${plural(futureAppointments, "deixa", "deixam")} de aparecer para a empresa`);
  if (queuedTasks) parts.push(`${queuedTasks} ${plural(queuedTasks, "tarefa automática", "tarefas automáticas")} na fila (lembretes, confirmações) ${plural(queuedTasks, "será cancelada", "serão canceladas")}`);
  return parts.join("; ") + ".";
}

// Modo da regra de módulos por empresa: o que cada um faz, em palavras para a equipe Naya.
export const ENFORCEMENT_MODES: Record<Enforcement, { label: string; text: string }> = {
  off: { label: "Desligada (off)", text: "Ligar ou desligar módulo só fica registrado: a empresa continua vendo tudo." },
  shadow: { label: "Simulação (shadow)", text: "Nada é bloqueado; cada bloqueio que aconteceria é registrado no histórico interno." },
  on: { label: "Valendo (on)", text: "Módulo desligado ou vencido some para a empresa e para a IA, e as tarefas dele deixam de entrar na fila." },
};
export const isEnforcement = (v: unknown): v is Enforcement => v === "off" || v === "shadow" || v === "on";

export type EnforcementCheck = { ok: true; needsConfirm: boolean; hides: string[] } | { ok: false; reason: string };

// Trocar o modo. Só 'on' muda o que a empresa vê, então só ele exige confirmação; "hides" diz o que vai sumir agora (módulos desligados ou vencidos).
export function checkEnforcementChange(from: Enforcement, to: Enforcement, views: readonly ModuleView[]): EnforcementCheck {
  if (from === to) return { ok: false, reason: `A regra já está em ${ENFORCEMENT_MODES[to].label}.` };
  const hides = to === "on" ? views.filter((v) => v.effective !== "ativo").map((v) => v.name) : [];
  return { ok: true, needsConfirm: to === "on", hides };
}
