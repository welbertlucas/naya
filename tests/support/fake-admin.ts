// Banco em memória que imita o cliente do servidor (service_role) nas operações que as páginas públicas usam:
// select (com contagem), insert (objeto ou lista), update, delete, filtros eq/neq/gt/is/in, single/maybeSingle e
// restrições únicas. Falha injetável por tabela e operação. Quem testa a RLS usa os testes de integração.
type Row = Record<string, unknown>;
type Err = { code: string; message: string } | null;

export function fakeAdmin(opts: { unique?: Record<string, string[][]>; fail?: (table: string, op: string, payload: Row | null) => Err } = {}) {
  const tables = new Map<string, Row[]>();
  const writes: { table: string; op: string; payload: Row | null }[] = [];
  let seq = 0;
  const rows = (t: string) => tables.get(t) ?? tables.set(t, []).get(t)!;

  function from(table: string) {
    const st = { op: "select", payload: null as Row | Row[] | null, filters: [] as ((r: Row) => boolean)[], count: false, head: false, returning: false };
    const run = (): { data: Row[]; error: Err; count: number | null } => {
      const injected = opts.fail?.(table, st.op, Array.isArray(st.payload) ? st.payload[0] : st.payload);
      if (injected) return { data: [], error: injected, count: null };
      if (st.op === "insert") {
        const list = Array.isArray(st.payload) ? st.payload : [st.payload!];
        const added: Row[] = [];
        for (const p of list) {
          const row: Row = { id: `${table}-${++seq}`, created_at: new Date().toISOString(), ...p };
          const clash = (opts.unique?.[table] ?? []).some((cols) => rows(table).some((r) => cols.every((c) => r[c] !== undefined && r[c] !== null && r[c] === row[c])));
          if (clash) return { data: [], error: { code: "23505", message: "duplicate key value violates unique constraint" }, count: null };
          added.push(row);
        }
        rows(table).push(...added);
        writes.push(...list.map((p) => ({ table, op: "insert", payload: p })));
        return { data: added.map((r) => ({ ...r })), error: null, count: null };
      }
      const hit = rows(table).filter((r) => st.filters.every((f) => f(r)));
      if (st.op === "update") { hit.forEach((r) => Object.assign(r, st.payload)); writes.push({ table, op: "update", payload: st.payload as Row }); }
      if (st.op === "delete") { tables.set(table, rows(table).filter((r) => !hit.includes(r))); writes.push({ table, op: "delete", payload: null }); }
      return { data: st.head ? [] : hit.map((r) => ({ ...r })), error: null, count: st.count ? hit.length : null };
    };
    const q: Record<string, unknown> = {
      select: (_cols?: string, o?: { count?: string; head?: boolean }) => { if (st.op !== "select") st.returning = true; st.count = !!o?.count; st.head = !!o?.head; return q; },
      insert: (p: Row | Row[]) => { st.op = "insert"; st.payload = p; return q; },
      update: (p: Row) => { st.op = "update"; st.payload = p; return q; },
      delete: () => { st.op = "delete"; return q; },
      eq: (c: string, v: unknown) => { st.filters.push((r) => r[c] === v); return q; },
      neq: (c: string, v: unknown) => { st.filters.push((r) => r[c] !== v); return q; },
      gt: (c: string, v: string) => { st.filters.push((r) => String(r[c] ?? "") > v); return q; },
      is: (c: string, v: null) => { st.filters.push((r) => (r[c] ?? null) === v); return q; },
      in: (c: string, v: unknown[]) => { st.filters.push((r) => v.includes(r[c])); return q; },
      order: () => q, limit: () => q,
      single: async () => { const r = run(); return { data: r.data[0] ?? null, error: r.error ?? (r.data.length ? null : { code: "PGRST116", message: "0 rows" }) }; },
      maybeSingle: async () => { const r = run(); return { data: r.data[0] ?? null, error: r.error }; },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
    };
    return q;
  }

  const seed = (table: string, ...list: Row[]) => { rows(table).push(...list.map((r) => ({ ...r }))); };
  return { db: { from } as never, tables, rows, writes, seed };
}

// Captura o redirect do Next como erro, para o teste ver para onde a ação mandaria a pessoa.
export const REDIRECT = (to: string) => { throw new Error(`REDIRECT:${to}`); };
export async function landing(p: Promise<unknown>): Promise<string> {
  try { await p; } catch (e) { const m = String((e as Error).message); if (m.startsWith("REDIRECT:")) return m.slice(9); throw e; }
  throw new Error("a ação terminou sem redirecionar");
}
export const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
};
