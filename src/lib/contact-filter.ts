import { INCOMPLETE_FILTER } from "@/lib/lead-rules";

// Filtro da lista de Contatos (busca, cadastro incompleto, etiqueta): uma definição só, usada pela lista, pelas ações em lote
// (etiquetar "todos do resultado") e pela exportação. Contato mesclado (arquivado) nunca entra.
export type ContactFilter = { busca?: string; filtro?: "incompletos"; etiqueta?: string };

export function parseContactFilter(raw: Record<string, unknown> | null | undefined): ContactFilter {
  const f: ContactFilter = {};
  const busca = typeof raw?.busca === "string" ? raw.busca.trim().slice(0, 60) : "";
  if (busca) f.busca = busca;
  if (raw?.filtro === "incompletos") f.filtro = "incompletos";
  const etiqueta = typeof raw?.etiqueta === "string" ? raw.etiqueta.trim().toLowerCase().slice(0, 30) : "";
  if (etiqueta) f.etiqueta = etiqueta;
  return f;
}

export const hasContactFilter = (f: ContactFilter) => !!(f.busca || f.filtro || f.etiqueta);

// Aplica o filtro a uma consulta de `contacts` (client_id já filtrado por quem chama).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyContactFilter<Q extends { is: any; or: any; contains: any }>(q: Q, f: ContactFilter): Q {
  let out = q.is("merged_into", null) as Q;
  if (f.busca) out = out.or(`name.ilike.%${f.busca.replace(/[%,()]/g, "")}%,phone.ilike.%${f.busca.replace(/\D/g, "") || "~"}%`) as Q;
  if (f.filtro === "incompletos") out = out.or(INCOMPLETE_FILTER) as Q;
  if (f.etiqueta) out = out.contains("tags", [f.etiqueta]) as Q;
  return out;
}

export const describeContactFilter = (f: ContactFilter) =>
  [f.busca ? `busca “${f.busca}”` : null, f.filtro ? "cadastro incompleto" : null, f.etiqueta ? `etiqueta #${f.etiqueta}` : null].filter(Boolean).join(", ");

export type ContactSelection = { all: false; ids: string[] } | { all: true; excluded: string[]; filter: Record<string, string> };

// Transforma a seleção da tela em lista de ids (no servidor, já dentro da empresa e com a permissão conferida pela ação).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function resolveSelectionIds(db: { from: (t: string) => any }, clientId: string, sel: ContactSelection, hardLimit = 100000): Promise<string[]> {
  if (!sel.all) return [...new Set(sel.ids.filter((x) => /^[0-9a-f-]{36}$/.test(x)))];
  const filter = parseContactFilter(sel.filter);
  const excluded = new Set(sel.excluded);
  const ids: string[] = [];
  for (let from = 0; from < hardLimit; from += 1000) {
    const { data } = await applyContactFilter(db.from("contacts").select("id").eq("client_id", clientId), filter).order("id").range(from, from + 999);
    for (const r of (data as { id: string }[] | null) ?? []) if (!excluded.has(r.id)) ids.push(r.id);
    if (!data || data.length < 1000) break;
  }
  return ids;
}
