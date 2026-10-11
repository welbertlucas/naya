// Banco em memória para os testes do gateway (F44): as restrições de unicidade do schema real, falha injetável e só as operações que o código usa.
// service_role (ignora a RLS), como o servidor. Quem testa isolamento por RLS usa os testes de integração.
type Row = Record<string, unknown>;
export const h = { tables: new Map<string, Row[]>(), fail: null as string | null };
// Chaves únicas do schema: channels(kind, external_id); gateway_instances(channel_id) e (driver, instance_name); secrets(client_id, owner_kind, owner_id, name).
const UNIQUE: Record<string, string[][]> = {
  channels: [["kind", "external_id"]], gateway_instances: [["channel_id"], ["driver", "instance_name"]], secrets: [["client_id", "owner_kind", "owner_id", "name"]],
};
const clash = (table: string, rows: Row[], row: Row, skip?: Row) => (UNIQUE[table] ?? []).some((cols) => rows.some((r) => r !== skip && cols.every((c) => r[c] === row[c])));

export function builder(table: string) {
  const rows = () => (h.tables.get(table) ?? h.tables.set(table, []).get(table)!);
  const st = { op: "select", payload: null as Row | null, onConflict: "", ignore: false, filters: [] as ((r: Row) => boolean)[], order: "" };
  const run = (): { hit: Row[]; error: { code: string } | null } => {
    if (h.fail === `${table}:${st.op}` || (st.payload && h.fail === `${table}:${st.op}:${String(st.payload.name)}`)) return { hit: [], error: { code: "XX000" } };
    if (st.op === "insert") {
      if (clash(table, rows(), st.payload!)) return { hit: [], error: { code: "23505" } };
      rows().push({ created_at: new Date(rows().length + 1).toISOString(), ...st.payload! }); return { hit: [], error: null };
    }
    if (st.op === "upsert") {
      const cols = st.onConflict.split(",");
      const cur = rows().find((r) => cols.every((c) => r[c] === st.payload![c]));
      if (cur) { if (!st.ignore) Object.assign(cur, st.payload); } else rows().push({ ...st.payload! });
      return { hit: [], error: null };
    }
    const hit = rows().filter((r) => st.filters.every((f) => f(r)));
    if (st.op === "update") { hit.forEach((r) => Object.assign(r, st.payload)); return { hit: [], error: null }; }
    if (st.order) hit.sort((a, b) => String(a[st.order]).localeCompare(String(b[st.order])));
    return { hit: hit.map((r) => ({ ...r })), error: null };
  };
  const q: Record<string, unknown> = {
    select: () => q, insert: (p: Row) => { st.op = "insert"; st.payload = p; return q; },
    upsert: (p: Row, o: { onConflict: string; ignoreDuplicates?: boolean }) => { st.op = "upsert"; st.payload = p; st.onConflict = o.onConflict; st.ignore = !!o.ignoreDuplicates; return q; },
    update: (p: Row) => { st.op = "update"; st.payload = p; return q; },
    eq: (c: string, v: unknown) => { st.filters.push((r) => r[c] === v); return q; },
    neq: (c: string, v: unknown) => { st.filters.push((r) => r[c] !== v); return q; },
    in: (c: string, v: unknown[]) => { st.filters.push((r) => v.includes(r[c])); return q; },
    order: (c: string) => { st.order = c; return q; },
    maybeSingle: async () => { const { hit, error } = run(); return { data: hit[0] ?? null, error }; },
    then: (ok: (v: unknown) => unknown) => { const { hit, error } = run(); return Promise.resolve({ data: hit, error }).then(ok); },
  };
  return q;
}
export const db = { from: builder } as never;

