// Banco falso em memória para testes unitários da camada de dados. Aplica de verdade os filtros (eq, in), a checagem de versão (eq em updated_at) e responde a consultas de uma
// linha (maybeSingle) e de lista (await direto). Várias "conexões" (admin, user) compartilham as mesmas tabelas; o log diz QUAL conexão fez cada escrita.
export type Row = Record<string, unknown>;
export type Op = { client: string; table: string; op: "insert" | "update" | "delete"; payload?: Row; id?: unknown };

export function fakeTables(tables: Record<string, Row[]>, opts: { failWrite?: (table: string, op: string, payload: Row) => boolean; failRead?: (table: string) => boolean; defaults?: Record<string, Row> } = {}) {
  const log: Op[] = [];
  let seq = 0;
  const client = (label: string) => ({
    from: (table: string) => {
      const filters: ((r: Row) => boolean)[] = [];
      let op: "select" | "insert" | "update" = "select";
      let payload: Row = {};
      const run = (): { rows: Row[]; error: { message: string } | null } => {
        const rows = (tables[table] ??= []);
        if (op === "insert") {
          if (opts.failWrite?.(table, "insert", payload)) return { rows: [], error: { message: "falha simulada" } };
          const row: Row = { id: `${table}-${++seq}`, updated_at: "2026-10-01T00:00:00.000Z", ...(opts.defaults?.[table] ?? {}), ...payload }; // defaults = os valores padrão da tabela no banco
          rows.push(row); log.push({ client: label, table, op: "insert", payload, id: row.id });
          return { rows: [row], error: null };
        }
        if (op === "select" && opts.failRead?.(table)) return { rows: [], error: { message: `relation "${table}" does not exist` } };
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (op === "update") {
          if (opts.failWrite?.(table, "update", payload)) return { rows: [], error: { message: "falha simulada" } };
          for (const r of hit) { Object.assign(r, payload); log.push({ client: label, table, op: "update", payload, id: r.id }); }
        }
        return { rows: hit, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q, insert: (p: Row) => { op = "insert"; payload = p; return q; }, update: (p: Row) => { op = "update"; payload = p; return q; },
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
        in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return q; },
        order: () => q, limit: () => q,
        maybeSingle: async () => { const r = run(); return { data: r.rows[0] ?? null, error: r.error }; },
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => { const r = run(); return Promise.resolve({ data: r.rows, error: r.error }).then(ok, bad); },
      };
      return q;
    },
  });
  return { tables, log, client };
}
