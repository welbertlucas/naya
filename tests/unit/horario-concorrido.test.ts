import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
let rows: { dow: number; hour: number; bookings: number }[] = [];
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: async () => ({ data: rows }) }) }));
const { demandInfo } = await import("@/lib/booking");

describe("horário concorrido (demandInfo)", () => {
  beforeEach(() => { rows = []; });

  it("sem histórico suficiente, não sinaliza nada (evita 'concorrido' com poucos dados)", async () => {
    rows = [{ dow: 6, hour: 9, bookings: 5 }]; // só 5 agendamentos ao todo: abaixo do mínimo
    const d = await demandInfo("x");
    expect(d.busyWeekday(6)).toBe(false);
    expect(d.busyHour(6, 9)).toBe(false);
  });

  it("com histórico real, sinaliza o dia e o horário que mais lotam", async () => {
    rows = [
      { dow: 6, hour: 9, bookings: 10 }, // sábado de manhã: muito procurado
      { dow: 6, hour: 14, bookings: 2 }, // sábado à tarde: normal
      { dow: 2, hour: 10, bookings: 3 }, // terça: pouco movimento, mas é o pico do dia
      { dow: 3, hour: 11, bookings: 2 }, // quarta: amostra pequena demais para esse dia
    ];
    const d = await demandInfo("x");
    expect(d.busyWeekday(6)).toBe(true);
    expect(d.busyWeekday(2)).toBe(false);
    expect(d.busyHour(6, 9)).toBe(true);
    expect(d.busyHour(6, 14)).toBe(false);
    expect(d.busyHour(2, 10)).toBe(true);
    expect(d.busyHour(3, 11)).toBe(false);
  });
});
