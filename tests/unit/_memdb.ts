// Banco em memória para testes unitários (só o que o módulo Questionários usa: select/insert/update/delete com eq/in/gte, maybeSingle/single e contagem).
export type Row = Record<string, unknown>;
export const db: Record<string, Row[]> = {};
let seq = 0;
export const resetDb = () => { for (const k of Object.keys(db)) delete db[k]; };
export const inserts: Record<string, number> = {}; // quantas linhas foram inseridas por tabela

export function table(name: string) {
  const rows = () => (db[name] ??= []);
  let mode: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row | Row[] = {};
  let head = false;
  const filters: ((r: Row) => boolean)[] = [];
  const api: Record<string, unknown> = {};
  const run = () => {
    const match = rows().filter((r) => filters.every((f) => f(r)));
    if (mode === "insert") {
      const made = (Array.isArray(payload) ? payload : [payload]).map((p) => ({ id: `id${++seq}`, created_at: new Date().toISOString(), token: `t${seq}`.padEnd(64, "0"), ...p }));
      rows().push(...made); inserts[name] = (inserts[name] ?? 0) + made.length; return made;
    }
    if (mode === "update") { match.forEach((r) => Object.assign(r, payload)); return match; }
    if (mode === "delete") { db[name] = rows().filter((r) => !match.includes(r)); return match; }
    return match;
  };
  const result = (single: boolean) => { const out = run(); return { data: single ? out[0] ?? null : out, error: null, count: out.length }; };
  Object.assign(api, {
    select: (_c?: string, o?: { head?: boolean }) => { head = !!o?.head; if (mode !== "insert" && mode !== "update") mode = "select"; return api; },
    insert: (p: Row | Row[]) => { mode = "insert"; payload = p; return api; },
    update: (p: Row) => { mode = "update"; payload = p; return api; },
    delete: () => { mode = "delete"; return api; },
    eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return api; },
    in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return api; },
    gte: (c: string, v: string) => { filters.push((r) => String(r[c]) >= v); return api; },
    maybeSingle: async () => result(true),
    single: async () => result(true),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(head ? { data: null, error: null, count: run().length } : result(false)).then(ok),
  });
  return api;
}
export const memClient = { from: (t: string) => table(t) };
