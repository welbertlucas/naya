// Relógio do cabeçalho no servidor: o primeiro render não depende da hora, então servidor e navegador geram o mesmo HTML
// (sem erro de hidratação). A hora só entra depois de o componente montar no navegador.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HeaderClock, HeaderClockView } from "@/components/header-clock";
import { formatClock } from "@/lib/header-clock";

const html = (props: { timezone: string | null | undefined; variant: "light" | "dark" }) => renderToStaticMarkup(createElement(HeaderClock, props));

afterEach(() => vi.useRealTimers());

describe("HeaderClock: primeiro render", () => {
  it("desenha só o espaço reservado: sem hora, sem data e escondido dos leitores de tela", () => {
    const h = html({ timezone: "America/Sao_Paulo", variant: "light" });
    expect(h).toContain('data-header-clock="loading"');
    expect(h).toContain('aria-hidden="true"');
    expect(h).not.toMatch(/\d{1,2}:\d{2}/);
    expect(h).not.toMatch(/(segunda|terça|quarta|quinta|sexta|sábado|domingo|seg\.|ter\.|qua\.|qui\.|sex\.|sáb\.|dom\.)/i);
    expect(h).not.toContain("<time");
  });
  it("é idêntico em instantes diferentes (nada depende do relógio no servidor)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-20T17:35:00Z"));
    const a = html({ timezone: "America/Sao_Paulo", variant: "light" });
    vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
    const b = html({ timezone: "America/Sao_Paulo", variant: "light" });
    expect(a).toBe(b);
  });
  it("reserva largura e altura para a barra não pular quando a hora aparecer", () => {
    expect(html({ timezone: "America/Sao_Paulo", variant: "light" })).toMatch(/min-w-\[6\.5rem\]/);
    expect(html({ timezone: "America/Sao_Paulo", variant: "light" })).toMatch(/h-\[34px\]/);
    expect(html({ timezone: "America/Sao_Paulo", variant: "dark" })).toMatch(/min-w-\[2\.6rem\] min-\[400px\]:min-w-\[4\.6rem\]/);
  });
  it("guarda o fuso resolvido: o da empresa, ou Brasília quando vazio ou inválido", () => {
    expect(html({ timezone: "America/Manaus", variant: "light" })).toContain('data-timezone="America/Manaus"');
    for (const tz of [null, undefined, "", "Marte/Olympus"]) expect(html({ timezone: tz, variant: "dark" })).toContain('data-timezone="America/Sao_Paulo"');
  });
  it("o relógio escuro some junto com o espaço reservado abaixo de 360px (sem folga vazia na barra)", () => {
    expect(html({ timezone: "America/Sao_Paulo", variant: "dark" })).toMatch(/hidden min-\[360px\]:flex/);
    expect(ready("dark")).toMatch(/hidden min-\[360px\]:flex/);
  });
  it("o claro nunca fica oculto: é a barra do computador", () => {
    expect(ready("light")).not.toMatch(/min-\[360px\]:flex/);
    expect(ready("light")).toMatch(/class="flex shrink-0 flex-col items-end justify-center leading-tight px-1"|class="shrink-0 flex-col items-end justify-center leading-tight flex px-1"/);
  });
  it("as duas versões (claro e escuro) existem", () => {
    expect(html({ timezone: "America/Sao_Paulo", variant: "light" })).toContain('data-variant="light"');
    expect(html({ timezone: "America/Sao_Paulo", variant: "dark" })).toContain('data-variant="dark"');
  });
});

const ready = (variant: "light" | "dark", iso = "2026-10-20T17:35:00Z", tz = "America/Sao_Paulo") =>
  renderToStaticMarkup(createElement(HeaderClockView, { now: formatClock(Date.parse(iso), tz), tz, variant }));

describe("HeaderClockView: relógio pronto", () => {
  it("claro: data curta (até xl) ou por extenso (xl ou mais) sobre a hora, com datetime e rótulo acessível completo", () => {
    const h = ready("light");
    expect(h).toContain('data-header-clock="ready"');
    expect(h).toMatch(/dateTime="2026-10-20T14:35"/i);
    expect(h).toContain('aria-label="terça-feira, 20 de outubro, 14:35"');
    expect(h).toContain('<span class="hidden xl:inline">terça-feira, 20 de outubro</span>');
    expect(h).toContain('<span class="xl:hidden">ter., 20 de out.</span>');
    expect(h).toContain(">14:35<");
    expect(h).toMatch(/tabular-nums/);
  });
  it("o texto visível some dos leitores de tela: quem lê é só o rótulo do relógio, sem repetir a data duas vezes", () => {
    const h = ready("light");
    const visible = h.match(/<span aria-hidden="true"/g) ?? [];
    expect(visible).toHaveLength(2);
    expect(h).not.toMatch(/aria-live/);
  });
  it("escuro: o relógio some abaixo de 360px; a data curta só entra a partir de 400px; a hora é branca", () => {
    const h = ready("dark");
    expect(h).toMatch(/class="shrink-0 flex-col items-end justify-center leading-tight hidden min-\[360px\]:flex"/);
    expect(h).toContain('class="hidden whitespace-nowrap text-[10.5px] text-side-muted min-[400px]:block">ter., 20 de out.</span>');
    expect(h).toContain("text-side-ink");
    // O texto visível não traz o dia por extenso. Só o rótulo acessível (aria-label) o tem.
    expect(h.replace(/aria-label="[^"]*"/, "")).not.toContain("terça-feira");
    expect(h).toContain('aria-label="terça-feira, 20 de outubro, 14:35"');
  });
  it("a hora e a data acompanham o fuso da empresa", () => {
    expect(ready("light", "2026-10-21T04:30:00Z", "America/Sao_Paulo")).toMatch(/dateTime="2026-10-21T01:30"/i);
    expect(ready("light", "2026-10-21T04:30:00Z", "America/Rio_Branco")).toMatch(/dateTime="2026-10-20T23:30"/i);
  });
});
