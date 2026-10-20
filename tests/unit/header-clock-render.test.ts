// Relógio do cabeçalho (barra do computador) no servidor: o primeiro render não depende da hora, então servidor e navegador geram o mesmo
// HTML (sem erro de hidratação). A hora só entra depois de o componente montar no navegador.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HeaderClock, HeaderClockView } from "@/components/header-clock";
import { formatClock } from "@/lib/header-clock";

const html = (timezone: string | null | undefined) => renderToStaticMarkup(createElement(HeaderClock, { timezone }));

afterEach(() => vi.useRealTimers());

describe("HeaderClock: primeiro render", () => {
  it("desenha só o espaço reservado: sem hora, sem data e escondido dos leitores de tela", () => {
    const h = html("America/Sao_Paulo");
    expect(h).toContain('data-header-clock="loading"');
    expect(h).toContain('aria-hidden="true"');
    expect(h).not.toMatch(/\d{1,2}:\d{2}/);
    expect(h).not.toMatch(/(segunda|terça|quarta|quinta|sexta|sábado|domingo|seg\.|ter\.|qua\.|qui\.|sex\.|sáb\.|dom\.)/i);
    expect(h).not.toContain("<time");
  });
  it("é idêntico em instantes diferentes (nada depende do relógio no servidor)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-20T17:35:00Z"));
    const a = html("America/Sao_Paulo");
    vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
    const b = html("America/Sao_Paulo");
    expect(a).toBe(b);
  });
  it("reserva largura e altura para a barra não pular quando a hora aparecer", () => {
    expect(html("America/Sao_Paulo")).toMatch(/min-w-\[6\.5rem\]/);
    expect(html("America/Sao_Paulo")).toMatch(/h-\[34px\]/);
  });
  it("guarda o fuso resolvido: o da empresa, ou Brasília quando vazio ou inválido", () => {
    expect(html("America/Manaus")).toContain('data-timezone="America/Manaus"');
    for (const tz of [null, undefined, "", "Marte/Olympus"]) expect(html(tz)).toContain('data-timezone="America/Sao_Paulo"');
  });
  it("não existe mais versão do celular: nada de variante, nem de regras de 360px e 400px", () => {
    const h = html("America/Sao_Paulo");
    expect(h).not.toContain("data-variant");
    expect(h).not.toMatch(/min-\[360px\]|min-\[400px\]/);
  });
});

const ready = (iso = "2026-10-20T17:35:00Z", tz = "America/Sao_Paulo") => renderToStaticMarkup(createElement(HeaderClockView, { now: formatClock(Date.parse(iso), tz), tz }));

describe("HeaderClockView: relógio pronto", () => {
  it("data curta (até xl) ou por extenso (xl ou mais) sobre a hora, com datetime e rótulo acessível completo", () => {
    const h = ready();
    expect(h).toContain('data-header-clock="ready"');
    expect(h).toMatch(/dateTime="2026-10-20T14:35"/i);
    expect(h).toContain('aria-label="terça-feira, 20 de outubro, 14:35"');
    expect(h).toContain('<span class="hidden xl:inline">terça-feira, 20 de outubro</span>');
    expect(h).toContain('<span class="xl:hidden">ter., 20 de out.</span>');
    expect(h).toContain(">14:35<");
    expect(h).toMatch(/tabular-nums/);
  });
  it("o texto visível some dos leitores de tela: quem lê é só o rótulo do relógio, sem repetir a data duas vezes", () => {
    const h = ready();
    expect(h.match(/<span aria-hidden="true"/g) ?? []).toHaveLength(2);
    expect(h).not.toMatch(/aria-live/);
  });
  it("a hora e a data acompanham o fuso da empresa", () => {
    expect(ready("2026-10-21T04:30:00Z", "America/Sao_Paulo")).toMatch(/dateTime="2026-10-21T01:30"/i);
    expect(ready("2026-10-21T04:30:00Z", "America/Rio_Branco")).toMatch(/dateTime="2026-10-20T23:30"/i);
  });
});
