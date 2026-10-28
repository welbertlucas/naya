import type { Audience } from "@/lib/campaign-audience";
import { applyConditions, type Conditions, describeConditions, SMART_LISTS } from "@/lib/radar";

// Público de uma campanha ou de uma máquina de e-mail (M2): lista pronta do Radar, filtro salvo, etiquetas, condições guardadas ou todos. Sempre dentro da empresa.
// "db" é a sessão (telas) ou o serviço (motor das máquinas); o filtro salvo é lido por ele, sempre com o id da empresa.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export type ResolvedAudience = { apply: (q: Query) => Query; label: string; order?: [string, boolean] };

export async function resolveAudienceWith(db: Db, clientId: string, a: Audience | null): Promise<ResolvedAudience | null> {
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
  const { data: f } = await db.from("crm_filters").select("name, conditions").eq("client_id", clientId).eq("id", a.filter_id).maybeSingle();
  return f ? { apply: (q) => applyConditions(q, f.conditions as Conditions), label: `Filtro salvo: ${f.name}` } : null;
}
