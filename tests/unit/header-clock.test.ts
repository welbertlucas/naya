// Relógio do cabeçalho: formato pt-BR, fuso da empresa, virada do dia e o agendamento por minuto (funções puras, sem navegador).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_TIMEZONE, formatClock, msUntilNextMinute, resolveTimezone, startMinuteTicker } from "@/lib/header-clock";

const at = (iso: string) => Date.parse(iso);

describe("formatClock: pt-BR no fuso da empresa", () => {
  it("terça-feira, 20 de outubro, 14:35 em Brasília (17:35 UTC)", () => {
    expect(formatClock(at("2026-10-20T17:35:00Z"), "America/Sao_Paulo")).toEqual({
      time: "14:35", long: "terça-feira, 20 de outubro", short: "ter., 20 de out.", iso: "2026-10-20T14:35", timezone: "America/Sao_Paulo",
    });
  });
  it("reproduz a referência da foto: seg., 05 de out. e 19:40", () => {
    const c = formatClock(at("2026-10-05T22:40:00Z"), "America/Sao_Paulo");
    expect(c.short).toBe("seg., 05 de out.");
    expect(c.time).toBe("19:40");
  });
  it("dia de um dígito: sem zero à esquerda por extenso, com zero no curto", () => {
    const c = formatClock(at("2026-10-05T22:40:00Z"), "America/Sao_Paulo");
    expect(c.long).toBe("segunda-feira, 5 de outubro");
  });
  it("os quatro fusos que o sistema oferece, para o mesmo instante", () => {
    const ms = at("2026-10-20T17:35:00Z");
    expect(formatClock(ms, "America/Sao_Paulo").time).toBe("14:35"); // UTC−3
    expect(formatClock(ms, "America/Manaus").time).toBe("13:35"); // UTC−4
    expect(formatClock(ms, "America/Rio_Branco").time).toBe("12:35"); // UTC−5
    expect(formatClock(ms, "America/Noronha").time).toBe("15:35"); // UTC−2
  });
  it("a data muda conforme o fuso: 04:30 UTC já é dia 21 em Brasília e ainda é dia 20 no Acre", () => {
    const ms = at("2026-10-21T04:30:00Z");
    expect(formatClock(ms, "America/Sao_Paulo").short).toBe("qua., 21 de out.");
    expect(formatClock(ms, "America/Rio_Branco").short).toBe("ter., 20 de out.");
  });
});

describe("virada do dia", () => {
  it("23:59 de terça vira 00:00 de quarta, com a data junto", () => {
    const before = formatClock(at("2026-10-21T02:59:50Z"), "America/Sao_Paulo");
    const after = formatClock(at("2026-10-21T03:00:00Z"), "America/Sao_Paulo");
    expect([before.time, before.short, before.iso]).toEqual(["23:59", "ter., 20 de out.", "2026-10-20T23:59"]);
    expect([after.time, after.short, after.iso]).toEqual(["00:00", "qua., 21 de out.", "2026-10-21T00:00"]);
  });
  it("meia-noite aparece como 00:00, nunca 24:00", () => {
    expect(formatClock(at("2026-10-21T03:00:00Z"), "America/Sao_Paulo").time).toBe("00:00");
    expect(formatClock(at("2026-10-21T03:00:00Z"), "America/Sao_Paulo").iso.endsWith("T00:00")).toBe(true);
  });
  it("virada de mês e de ano", () => {
    expect(formatClock(at("2027-01-01T02:59:00Z"), "America/Sao_Paulo").long).toBe("quinta-feira, 31 de dezembro");
    expect(formatClock(at("2027-01-01T03:00:00Z"), "America/Sao_Paulo").long).toBe("sexta-feira, 1 de janeiro");
  });
});

describe("resolveTimezone: o relógio nunca mostra erro", () => {
  it("fuso válido segue como está", () => {
    expect(resolveTimezone("America/Manaus")).toBe("America/Manaus");
  });
  it("vazio, nulo, indefinido ou só espaços caem em Brasília", () => {
    for (const v of [null, undefined, "", "   "]) expect(resolveTimezone(v)).toBe(FALLBACK_TIMEZONE);
  });
  it("fuso inválido cai em Brasília", () => {
    expect(resolveTimezone("Marte/Olympus")).toBe(FALLBACK_TIMEZONE);
    expect(formatClock(at("2026-10-20T17:35:00Z"), "Marte/Olympus")).toMatchObject({ time: "14:35", timezone: FALLBACK_TIMEZONE });
  });
});

describe("msUntilNextMinute", () => {
  it("falta o resto do minuto, mais uma folga curta", () => {
    expect(msUntilNextMinute(at("2026-10-20T12:00:00.000Z"))).toBe(60_025);
    expect(msUntilNextMinute(at("2026-10-20T12:00:30.000Z"))).toBe(30_025);
    expect(msUntilNextMinute(at("2026-10-20T12:00:59.999Z"))).toBe(26);
  });
  it("sempre positivo e no máximo um minuto e a folga", () => {
    for (let s = 0; s < 120; s += 7) {
      const d = msUntilNextMinute(at("2026-10-20T12:00:00Z") + s * 1000 + 123);
      expect(d).toBeGreaterThan(0);
      expect(d).toBeLessThanOrEqual(60_025);
    }
  });
});

describe("startMinuteTicker", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(at("2026-10-20T12:00:30Z")); });
  afterEach(() => vi.useRealTimers());

  it("só dispara no começo de cada minuto, não a cada segundo", () => {
    const tick = vi.fn();
    const stop = startMinuteTicker(Date.now, tick);
    vi.advanceTimersByTime(29_000);
    expect(tick).not.toHaveBeenCalled(); // 12:00:59
    vi.advanceTimersByTime(1_100);
    expect(tick).toHaveBeenCalledTimes(1); // passou de 12:01:00
    vi.advanceTimersByTime(60_000);
    expect(tick).toHaveBeenCalledTimes(2); // 12:02:00
    stop();
  });
  it("cada disparo cai logo depois da virada do minuto", () => {
    const seen: string[] = [];
    const stop = startMinuteTicker(Date.now, () => seen.push(new Date(Date.now()).toISOString()));
    vi.advanceTimersByTime(3 * 60_000);
    stop();
    expect(seen).toEqual(["2026-10-20T12:01:00.025Z", "2026-10-20T12:02:00.025Z", "2026-10-20T12:03:00.025Z"]);
  });
  it("parar antes do primeiro minuto cancela tudo, e parar depois não deixa timer vivo", () => {
    const tick = vi.fn();
    startMinuteTicker(Date.now, tick)();
    vi.advanceTimersByTime(5 * 60_000);
    expect(tick).not.toHaveBeenCalled();
    const stop = startMinuteTicker(Date.now, tick);
    vi.advanceTimersByTime(61_000);
    expect(tick).toHaveBeenCalledTimes(1);
    stop();
    vi.advanceTimersByTime(5 * 60_000);
    expect(tick).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("a virada do dia aparece no disparo seguinte, com hora e data juntas", () => {
    vi.setSystemTime(at("2026-10-21T02:59:50Z")); // 23:59:50 em Brasília
    const frames: string[] = [];
    const stop = startMinuteTicker(Date.now, () => { const c = formatClock(Date.now(), "America/Sao_Paulo"); frames.push(`${c.short} ${c.time}`); });
    vi.advanceTimersByTime(11_000);
    stop();
    expect(frames).toEqual(["qua., 21 de out. 00:00"]);
  });
});
