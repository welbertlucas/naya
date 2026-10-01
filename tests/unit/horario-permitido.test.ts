import { describe, expect, it } from "vitest";
import { isBusinessOpen, isQuietNow, nextAllowedSend, type BusinessHours } from "@/lib/core-rules";

const TZ = "America/Sao_Paulo";
// "2026-10-01T22:30:00-03:00" etc.: horário local de Brasília, expresso com o offset certo pra não depender do
// fuso de quem roda o teste. 2026-10-01 é quinta-feira.
const at = (hhmm: string) => new Date(`2026-10-01T${hhmm}:00-03:00`);
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6];
const ACADEMIA: BusinessHours = { days: ALL_WEEK, open: "06:00", close: "22:00" };

describe("Horário silencioso do agendador (janela que atravessa a meia-noite, ex.: 21:00–08:00)", () => {
  it("está em silêncio depois do início e antes da meia-noite", () => {
    expect(isQuietNow(at("22:00"), TZ, "21:00", "08:00")).toBe(true);
  });
  it("está em silêncio depois da meia-noite e antes do fim", () => {
    expect(isQuietNow(at("03:00"), TZ, "21:00", "08:00")).toBe(true);
  });
  it("não está em silêncio durante o dia", () => {
    expect(isQuietNow(at("14:00"), TZ, "21:00", "08:00")).toBe(false);
  });
  it("o fim da janela já não conta como silêncio (limite exclusivo)", () => {
    expect(isQuietNow(at("08:00"), TZ, "21:00", "08:00")).toBe(false);
  });
  it("também funciona numa janela que não atravessa a meia-noite (ex.: 12:00–13:00)", () => {
    expect(isQuietNow(at("12:30"), TZ, "12:00", "13:00")).toBe(true);
    expect(isQuietNow(at("14:00"), TZ, "12:00", "13:00")).toBe(false);
  });
});

describe("Horário de funcionamento (client_settings.booking_days/booking_open/booking_close)", () => {
  it("dentro do expediente, num dia permitido: aberto", () => {
    expect(isBusinessOpen(at("10:00"), TZ, ACADEMIA)).toBe(true);
  });
  it("antes de abrir: fechado", () => {
    expect(isBusinessOpen(at("05:00"), TZ, ACADEMIA)).toBe(false);
  });
  it("no exato horário de abrir: aberto (limite inclusivo no início)", () => {
    expect(isBusinessOpen(at("06:00"), TZ, ACADEMIA)).toBe(true);
  });
  it("no exato horário de fechar: já fechado (limite exclusivo no fim)", () => {
    expect(isBusinessOpen(at("22:00"), TZ, ACADEMIA)).toBe(false);
  });
  it("num dia da semana fora dos dias permitidos: fechado mesmo dentro do horário", () => {
    expect(isBusinessOpen(at("10:00"), TZ, { ...ACADEMIA, days: [0, 6] })).toBe(false); // só fim de semana; 1/10/2026 é quinta
  });
});

describe("Próximo horário permitido (nextAllowedSend): silêncio + horário de funcionamento juntos", () => {
  it("já dentro das duas regras: o próximo horário é agora mesmo", () => {
    expect(nextAllowedSend(at("14:00"), TZ, { start: "21:00", end: "08:00" }, ACADEMIA).getTime()).toBe(at("14:00").getTime());
  });

  it("sem horário de funcionamento informado (business=null): só o silêncio vale, igual antes", () => {
    const next = nextAllowedSend(at("22:00"), TZ, { start: "21:00", end: "08:00" }, null);
    expect(isQuietNow(next, TZ, "21:00", "08:00")).toBe(false);
  });

  // Os exemplos do roadmap, isolando a camada de horário de funcionamento: silêncio 02:00-04:00 (bem estreito,
  // de propósito, só pra não interferir nestes casos) e academia 06:00-22:00.
  it("exemplo 1: lembrete teórico 05:00 (antes de abrir) → adia para as 06:00", () => {
    const next = nextAllowedSend(at("05:00"), TZ, { start: "02:00", end: "04:00" }, ACADEMIA);
    expect(next.getTime()).toBe(at("06:00").getTime());
  });
  it("exemplo 2: lembrete teórico 08:00 (dentro do expediente) → envia às 08:00, sem adiar", () => {
    const next = nextAllowedSend(at("08:00"), TZ, { start: "02:00", end: "04:00" }, ACADEMIA);
    expect(next.getTime()).toBe(at("08:00").getTime());
  });
  it("exemplo 3: lembrete teórico 04:30 (antes de abrir) → adia para as 06:00", () => {
    const next = nextAllowedSend(at("04:30"), TZ, { start: "02:00", end: "04:00" }, ACADEMIA);
    expect(next.getTime()).toBe(at("06:00").getTime());
  });
  it("exemplo 4: lembrete teórico 21:00, dentro do expediente e fora do silêncio da empresa (23:00-07:00) → envia às 21:00", () => {
    const next = nextAllowedSend(at("21:00"), TZ, { start: "23:00", end: "07:00" }, ACADEMIA);
    expect(next.getTime()).toBe(at("21:00").getTime());
  });

  it("com o silêncio PADRÃO (21:00-08:00): 05:00 cai dentro do silêncio também, então o próximo horário é 08:00, não 06:00 — o silêncio estende o adiamento além da simples abertura", () => {
    const next = nextAllowedSend(at("05:00"), TZ, { start: "21:00", end: "08:00" }, ACADEMIA);
    expect(next.getTime()).toBe(at("08:00").getTime());
  });

  it("conflito: o silêncio sempre vence, mesmo dentro do horário de funcionamento", () => {
    // 21:30 está dentro do expediente da academia (06-22h não bate, mas digamos um posto 24h) e dentro do silêncio padrão.
    const posto24h: BusinessHours = { days: ALL_WEEK, open: "00:00", close: "23:59" };
    const next = nextAllowedSend(at("21:30"), TZ, { start: "21:00", end: "08:00" }, posto24h);
    expect(isQuietNow(next, TZ, "21:00", "08:00")).toBe(false); // nunca manda dentro do silêncio, mesmo "aberto" o dia todo
  });
});
