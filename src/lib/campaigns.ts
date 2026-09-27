import "server-only";
import type { Audience } from "@/lib/campaign-audience";
import { applyConditions, type Conditions, describeConditions, listRows, SMART_LISTS } from "@/lib/radar";
import { createClient } from "@/lib/supabase/server";

// Criador de campanhas: resolve o público (sempre dentro da empresa, com as regras de acesso de quem pediu).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;
export const CAMPAIGN_STATUS: Record<string, { label: string; tone: "muted" | "brand" | "ok" | "bad" }> = {
  rascunho: { label: "Rascunho", tone: "muted" },
  agendada: { label: "Agendada", tone: "brand" },
  na_fila: { label: "Na fila de envio", tone: "ok" },
  cancelada: { label: "Cancelada", tone: "bad" },
};

export async function resolveAudience(clientId: string, a: Audience | null): Promise<{ apply: (q: Query) => Query; label: string; order?: [string, boolean] } | null> {
  if (!a) return null;
  if (a.type === "todos") return { apply: (q) => q, label: "Todos os contatos" };
  if (a.type === "lista") {
    const l = SMART_LISTS.find((x) => x.key === a.list);
    return l ? { apply: l.apply, label: `Radar: ${l.title}`, order: l.order } : null;
  }
  if (a.type === "etiquetas") return { apply: (q) => q.overlaps("tags", a.tags), label: `Etiqueta: ${a.tags.join(", ")}` };
  if (a.type === "novo") {
    const c = a.conditions as Conditions;
    return { apply: (q) => applyConditions(q, c), label: `Filtro: ${describeConditions(c)}` };
  }
  const supabase = await createClient();
  const { data: f } = await supabase.from("crm_filters").select("name, conditions").eq("client_id", clientId).eq("id", a.filter_id).maybeSingle();
  return f ? { apply: (q) => applyConditions(q, f.conditions as Conditions), label: `Filtro salvo: ${f.name}` } : null;
}

// Quem recebe: quem está no público e não pediu para parar de receber mensagens.
export async function audienceRows(clientId: string, a: Audience | null, limit = 2000) {
  const r = await resolveAudience(clientId, a);
  if (!r) return { label: "Escolha o público", rows: [], optedOut: 0 };
  const all = await listRows(clientId, r.apply, r.order, limit);
  const rows = all.filter((x) => !x.opt_out);
  return { label: r.label, rows, optedOut: all.length - rows.length };
}

export async function tagsInUse(clientId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("contacts").select("tags").eq("client_id", clientId).neq("tags", "{}").limit(5000);
  const count = new Map<string, number>();
  for (const r of data ?? []) for (const t of r.tags as string[]) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([tag, n]) => ({ tag, n }));
}
