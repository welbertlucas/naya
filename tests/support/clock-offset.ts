// Varredura de datas fixas (F28), só local: NAYA_CLOCK_OFFSET_DAYS=30 roda a suíte com o relógio N dias à frente.
// Só o Date é adiantado (timers seguem reais); o PGlite herda o relógio do processo, então now() do banco acompanha.
import { vi } from "vitest";

const days = Number(process.env.NAYA_CLOCK_OFFSET_DAYS ?? 0);
if (Number.isFinite(days) && days !== 0) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + days * 86400000, shouldAdvanceTime: true });
}
