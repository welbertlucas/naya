// saveService (Configurações → Atendimento e agenda): os dias que a tela mostra são os que ficam salvos.
// Sem nenhum dia marcado grava o padrão da empresa (segunda a sábado, igual ao default do banco e à leitura em booking.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));

const updates: { table: string; patch: Record<string, unknown>; clientId?: unknown }[] = [];
let perms: string[] = ["configuracoes"];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === "clients" ? { id: "empresa-a", slug: "a" } : null }) }) }),
      update: (patch: Record<string, unknown>) => ({ eq: async (_col: string, clientId: unknown) => { updates.push({ table, patch, clientId }); return { error: null }; } }),
    }),
    rpc: async () => ({ data: perms }),
  }),
}));

import { saveService } from "@/app/c/[slug]/configuracoes/actions";
import { DEFAULT_BOOKING_DAYS } from "@/lib/agenda-ui";

const run = async (days: string[], extra: Record<string, string> = {}) => {
  const f = new FormData();
  f.set("slug", "a");
  for (const d of days) f.append("days", d);
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  await saveService(f).catch((e: Error) => { if (!e.message.startsWith("REDIRECT:")) throw e; });
  return updates.find((u) => "booking_days" in u.patch)!;
};

beforeEach(() => { updates.length = 0; perms = ["configuracoes"]; });

describe("saveService: dias de atendimento", () => {
  it("sem nenhum dia marcado grava segunda a sábado (o padrão que a leitura e o banco já usam)", async () => {
    const saved = await run([]);
    expect(saved.patch.booking_days).toEqual(DEFAULT_BOOKING_DAYS);
    expect(saved.patch.booking_days).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("com dias marcados grava exatamente esses, em ordem", async () => {
    expect((await run(["5", "1", "3"])).patch.booking_days).toEqual([1, 3, 5]);
    updates.length = 0;
    expect((await run(["0"])).patch.booking_days).toEqual([0]);
  });
  it("ignora valores inválidos e cai no padrão se só houver inválidos", async () => {
    expect((await run(["9", "-2", "abc"])).patch.booking_days).toEqual(DEFAULT_BOOKING_DAYS);
  });
  it("grava só na empresa do formulário e mantém os demais campos como antes", async () => {
    const saved = await run(["2"], { booking_open: "08:00", booking_close: "17:30", booking_step: "20", booking_notice_hours: "1", booking_max_days: "45", booking_enabled: "on" });
    expect(saved.clientId).toBe("empresa-a");
    expect(saved.patch).toMatchObject({ booking_open: "08:00", booking_close: "17:30", booking_step: 20, booking_notice_hours: 1, booking_max_days: 45, booking_enabled: true, booking_needs_approval: false });
  });
  it("sem a permissão de configurações não grava nada", async () => {
    perms = ["agenda"];
    await run([]).catch(() => {});
    expect(updates).toEqual([]);
  });
});
