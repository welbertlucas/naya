// Ações de Configurações → horários por dia, datas especiais e feriados nacionais.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));

type Op = { table: string; op: string; payload?: unknown; filters: [string, unknown][] };
const ops: Op[] = [];
let perms: string[] = ["configuracoes"];
let existingDays: string[] = [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: perms }),
    from: (table: string) => {
      const op: Op = { table, op: "select", filters: [] };
      const chain: Record<string, unknown> = {};
      const done = () => { ops.push(op); return Promise.resolve({ data: table === "business_exceptions" && op.op === "select" ? existingDays.map((day) => ({ day })) : table === "clients" ? { id: "empresa-a", slug: "a" } : null, error: null }); };
      chain.select = () => { op.op = "select"; return chain; };
      chain.eq = (c: string, v: unknown) => { op.filters.push([c, v]); return chain; };
      chain.in = (c: string, v: unknown) => { op.filters.push([c, v]); return chain; };
      chain.maybeSingle = async () => ({ data: table === "clients" ? { id: "empresa-a", slug: "a" } : null });
      chain.upsert = (payload: unknown) => { op.op = "upsert"; op.payload = payload; return done(); };
      chain.insert = (payload: unknown) => { op.op = "insert"; op.payload = payload; return done(); };
      chain.update = (payload: unknown) => { op.op = "update"; op.payload = payload; return chain; };
      chain.delete = () => { op.op = "delete"; return chain; };
      chain.then = (resolve: (v: unknown) => unknown) => done().then(resolve);
      return chain;
    },
  }),
}));

import { addNationalHolidays, clearWeeklyHours, deleteException, saveException, saveWeeklyHours } from "@/app/c/[slug]/configuracoes/actions";

const run = async (fn: (f: FormData) => Promise<void>, fields: Record<string, string | string[]>) => {
  const f = new FormData();
  f.set("slug", "a");
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  let to = "";
  await fn(f).catch((e: Error) => { if (!e.message.startsWith("REDIRECT:")) throw e; to = decodeURIComponent(e.message.slice(9)); });
  return to;
};
const weekdays = { open_1: "on", from_1: "09:00", to_1: "18:00", open_2: "on", from_2: "05:00", to_2: "23:00", bfrom_2: "08:00", buntil_2: "20:00", open_6: "on", from_6: "08:00", to_6: "13:00" };
const find = (table: string, op: string) => ops.find((o) => o.table === table && o.op === op);

beforeEach(() => { ops.length = 0; perms = ["configuracoes"]; existingDays = []; });

describe("saveWeeklyHours", () => {
  it("grava os 7 dias da empresa certa e atualiza o resumo do funcionamento em client_settings", async () => {
    const to = await run(saveWeeklyHours, weekdays);
    expect(to).toMatch(/Horários por dia salvos/);
    const rows = find("business_hours", "upsert")!.payload as { client_id: string; weekday: number; is_open: boolean; open_time: string; book_from: string | null }[];
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.client_id === "empresa-a")).toBe(true);
    expect(rows.find((r) => r.weekday === 2)).toMatchObject({ is_open: true, open_time: "05:00", book_from: "08:00" });
    expect(rows.find((r) => r.weekday === 0)).toMatchObject({ is_open: false });
    expect(find("client_settings", "update")!.payload).toMatchObject({ booking_days: [1, 2, 6], booking_open: "05:00", booking_close: "23:00" });
  });
  it("dado inválido não grava nada e avisa", async () => {
    const to = await run(saveWeeklyHours, { ...weekdays, bfrom_2: "04:00" });
    expect(to).toMatch(/Terça-feira.*dentro do horário de funcionamento/);
    expect(find("business_hours", "upsert")).toBeUndefined();
    expect(find("client_settings", "update")).toBeUndefined();
  });
  it("sem a permissão de configurações não grava", async () => {
    perms = ["agenda"];
    await run(saveWeeklyHours, weekdays);
    expect(find("business_hours", "upsert")).toBeUndefined();
  });
});

describe("clearWeeklyHours e exceções", () => {
  it("voltar ao padrão apaga só os horários da empresa", async () => {
    await run(clearWeeklyHours, {});
    expect(find("business_hours", "delete")!.filters).toContainEqual(["client_id", "empresa-a"]);
  });
  it("data especial é gravada na empresa certa, uma por dia", async () => {
    await run(saveException, { day: "2026-12-24", kind: "horario_especial", from: "09:00", to: "13:00", label: "Véspera" });
    expect(find("business_exceptions", "upsert")!.payload).toMatchObject({ client_id: "empresa-a", day: "2026-12-24", kind: "horario_especial", open_time: "09:00", close_time: "13:00", label: "Véspera" });
    ops.length = 0;
    expect(await run(saveException, { day: "2026-02-31", kind: "fechado" })).toMatch(/data válida/);
    expect(find("business_exceptions", "upsert")).toBeUndefined();
  });
  it("remover filtra pela empresa além do id (não apaga data de outra empresa)", async () => {
    await run(deleteException, { id: "x1" });
    expect(find("business_exceptions", "delete")!.filters).toEqual(expect.arrayContaining([["id", "x1"], ["client_id", "empresa-a"]]));
  });
});

describe("addNationalHolidays", () => {
  const year = new Date().getFullYear();
  it("fecha só os feriados marcados, com nome da nossa lista (o nome do formulário é ignorado)", async () => {
    const to = await run(addNationalHolidays, { holiday: [`${year}-12-25`, `${year}-01-01`, "2099-01-01"], label: "hackeado" });
    const rows = find("business_exceptions", "insert")!.payload as { client_id: string; day: string; kind: string; label: string }[];
    expect(rows.map((r) => r.day).sort()).toEqual([`${year}-01-01`, `${year}-12-25`]); // data desconhecida é descartada
    expect(rows.every((r) => r.client_id === "empresa-a" && r.kind === "fechado")).toBe(true);
    expect(rows.find((r) => r.day === `${year}-12-25`)!.label).toBe("Natal");
    expect(to).toMatch(/2 feriados marcados como fechado/);
  });
  it("não sobrescreve uma data que já tem cadastro", async () => {
    existingDays = [`${year}-12-25`];
    const to = await run(addNationalHolidays, { holiday: [`${year}-12-25`, `${year}-01-01`] });
    expect((find("business_exceptions", "insert")!.payload as { day: string }[]).map((r) => r.day)).toEqual([`${year}-01-01`]);
    expect(to).toMatch(/1 já estava cadastrado/);
  });
  it("sem nenhum feriado marcado, não grava", async () => {
    expect(await run(addNationalHolidays, {})).toMatch(/Marque ao menos um feriado/);
    expect(find("business_exceptions", "insert")).toBeUndefined();
  });
  it("sem a permissão de configurações não grava", async () => {
    perms = ["agenda"];
    await run(addNationalHolidays, { holiday: [`${year}-12-25`] });
    expect(find("business_exceptions", "insert")).toBeUndefined();
  });
});
