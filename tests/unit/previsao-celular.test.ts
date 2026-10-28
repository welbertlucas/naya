// Previsão do tempo no celular: a versão compacta do botão (ao lado da busca na barra escura) e a vaga `trailing` da barra de busca.
// O computador não muda: o mesmo botão, sem as marcas do modo compacto. Tudo renderizado no servidor, sem navegador e sem rede.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ weather: null as unknown, calls: [] as unknown[][] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/weather", () => ({ getWeather: async (...args: unknown[]) => { h.calls.push(args); return h.weather; } }));
vi.mock("@/app/c/[slug]/assistant-actions", () => ({ askAssistant: async () => null, confirmAssistantAction: async () => ({ ok: true, message: "" }) }));

import { CommandBar } from "@/components/command-bar";
import { WeatherChip } from "@/components/weather-chip";
import { WeatherSlot } from "@/components/weather-slot";
import type { Weather } from "@/lib/weather-shared";

const W: Weather = {
  city: "São Paulo", temp: 24, code: 2, tips: ["Semana de tempo estável."],
  days: [{ date: "2026-10-20", code: 2, max: 27, min: 18, rain: 10 }, { date: "2026-10-21", code: 61, max: 22, min: 16, rain: 70 }],
};
const chip = (compact?: boolean) => renderToStaticMarkup(createElement(WeatherChip, { w: W, today: "2026-10-20", compact }));
const slot = async (props: { city: string | null; enabled: boolean; compact?: boolean }) => {
  const out = await WeatherSlot({ slug: "emp-a", segment: "estetica", ...props });
  return out === null ? null : renderToStaticMarkup(out);
};

beforeEach(() => { h.weather = W; h.calls = []; });

describe("WeatherChip compacto (barra escura do celular)", () => {
  it("abaixo de 640px só o ícone do tempo e a temperatura; a cidade entra a partir de 640px", () => {
    const m = chip(true);
    expect(m).toMatch(/<span class="relative grid place-items-center max-\[340px\]:hidden sm:hidden"><svg/); // ícone, só no celular
    expect(m).toContain('<b class="text-sm font-bold hidden sm:inline">São Paulo</b>');
    expect(m).toContain(">24°<");
  });
  it("abaixo de 340px o ícone some e fica só a temperatura (a busca precisa do espaço)", () => {
    expect(chip(true)).toContain("max-[340px]:hidden");
    expect(chip(false)).not.toContain("max-[340px]:hidden");
  });
  it("o resumo do dia (condição, máx e mín) continua a partir de 768px, como no computador", () => {
    expect(chip(true)).toContain("hidden text-[11px] text-white/75 md:inline");
    expect(chip(true)).toContain("Máx 27° Mín 18°");
  });
  it("sem texto de cidade na tela pequena, o rótulo acessível diz tudo: cidade, temperatura e condição", () => {
    expect(chip(true)).toContain('aria-label="Previsão do tempo em São Paulo: 24°, Poucas nuvens"');
  });
  it("ocupa a altura da busca ao lado (a caixa de fora é flex)", () => {
    expect(chip(true)).toMatch(/^<div class="relative shrink-0 flex">/);
  });
  it("continua abrindo a mesma previsão da semana (botão com aria-expanded, mesmo conteúdo)", () => {
    expect(chip(true)).toContain('aria-expanded="false"');
  });
});

describe("WeatherChip no computador: não mudou", () => {
  it("sem ícone, sem rótulo extra, cidade sempre visível e a caixa de fora como antes", () => {
    const m = chip(false);
    expect(m).not.toContain("sm:hidden");
    expect(m).not.toContain("aria-label=");
    expect(m).toContain('<b class="text-sm font-bold ">São Paulo</b>');
    expect(m).toMatch(/^<div class="relative shrink-0 ">/);
  });
  it("sem a propriedade compact é igual a compact={false}", () => {
    expect(chip(undefined)).toBe(chip(false));
  });
});

describe("WeatherSlot", () => {
  it("desligada: não desenha nada, no computador e no celular", async () => {
    expect(await slot({ city: "São Paulo", enabled: false })).toBeNull();
    expect(await slot({ city: "São Paulo", enabled: false, compact: true })).toBeNull();
    expect(h.calls).toHaveLength(0); // nem chama a previsão
  });
  it("com previsão: repassa o modo compacto ao botão", async () => {
    expect(await slot({ city: "São Paulo", enabled: true, compact: true })).toContain('aria-label="Previsão do tempo em São Paulo');
    expect(await slot({ city: "São Paulo", enabled: true })).not.toContain("aria-label=");
    expect(h.calls[0]).toEqual(["São Paulo", "estetica"]);
  });
  it("sem cidade: um link para definir a cidade, em tom escuro no celular e claro no computador", async () => {
    h.weather = null;
    const dark = (await slot({ city: null, enabled: true, compact: true }))!;
    const light = (await slot({ city: null, enabled: true }))!;
    expect(dark).toContain('href="/c/emp-a/configuracoes"');
    expect(dark).toContain("border-side-line bg-side-hover");
    expect(dark).toContain('aria-label="Informe a cidade para ver a previsão do tempo"');
    expect(light).toContain("border-line bg-surface");
    expect(light).not.toContain("aria-label=");
    expect(h.calls).toHaveLength(0); // sem cidade, não consulta nada
  });
  it("cidade que a previsão não achou: o link avisa, igual nas duas versões", async () => {
    h.weather = null;
    expect(await slot({ city: "Lugar Nenhum", enabled: true, compact: true })).toContain("Não encontrei a previsão para “Lugar Nenhum”");
    expect(await slot({ city: "Lugar Nenhum", enabled: true })).toContain("Não encontrei a previsão para “Lugar Nenhum”");
  });
});

describe("CommandBar: vaga ao lado do campo", () => {
  // O React acrescenta ao fim um <script> de replay de formulário; fora da conta.
  const bar = (trailing?: React.ReactNode) => renderToStaticMarkup(createElement(CommandBar, { slug: "emp-a", placeholder: "Peça para a Naya", examples: [], help: "", trailing })).replace(/<script>[\s\S]*<\/script>$/, "");
  it("sem nada na vaga, o desenho é o de sempre: campo ocupa a linha e o atalho ⌘K segue lá", () => {
    const m = bar();
    expect(m).toMatch(/^<div class="relative flex w-full items-stretch gap-2"><div class="min-w-0 flex-1"><form /);
    expect(m).toContain("⌘K");
    expect(m).toContain('placeholder="Peça para a Naya"');
    expect(m).not.toContain("data-extra");
  });
  it("a vaga fica depois do campo, na mesma linha", () => {
    const m = bar(createElement("div", { "data-extra": "" }));
    expect(m.indexOf("</form>")).toBeGreaterThan(-1);
    expect(m.indexOf("data-extra")).toBeGreaterThan(m.indexOf("</form>"));
    expect(m).toMatch(/<div data-extra=""><\/div><\/div>$/);
  });
  it("o campo encolhe (min-w-0 flex-1) para dar lugar à vaga, e o painel de resultados fica fechado até clicar", () => {
    const m = bar(createElement("div", { "data-extra": "" }));
    expect(m).toContain('class="min-w-0 flex-1"');
    expect(m).not.toContain("Peça como falaria");
    expect(m).not.toContain("absolute inset-x-0 top-full");
  });
});
