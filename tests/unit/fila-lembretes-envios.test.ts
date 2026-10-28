// R5 (docs/DESENHO_RADAR_CAMPANHAS.md): a fila se divide pelo que é. Radar: "Lembretes da equipe"; Marketing Digital: "Fila de envios".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sendOrigin } from "@/lib/fila-envios";
import { AREAS } from "@/lib/nav-areas";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const items = (k: keyof typeof AREAS) => AREAS[k].groups.flatMap((g) => g.items);

describe("R5: de onde veio cada envio", () => {
  it("mensagem de campanha mostra o nome da campanha; campanha apagada não quebra", () => {
    expect(sendOrigin({ campaign_id: "c1", reason: "Campanha: Dia das Mães" }, "Dia das Mães")).toBe("Campanha: Dia das Mães");
    expect(sendOrigin({ campaign_id: "c1", reason: null }, null)).toBe("Campanha: campanha apagada");
  });
  it("arte, pesquisa e convite de indicação mantêm o motivo que a tela gravou", () => {
    expect(sendOrigin({ campaign_id: null, reason: "Campanha: Arte da semana" }, null)).toBe("Campanha: Arte da semana");
    expect(sendOrigin({ campaign_id: null, reason: "Pesquisa: NPS de outubro" }, null)).toBe("Pesquisa: NPS de outubro");
    expect(sendOrigin({ campaign_id: null, reason: "Convite para indicar" }, null)).toBe("Convite para indicar");
  });
  it("o que veio de uma lista do Radar (sem campanha e sem motivo conhecido) aparece como 'Enviada pelo Radar'", () => {
    expect(sendOrigin({ campaign_id: null, reason: "Aniversariantes da semana" }, null)).toBe("Enviada pelo Radar · Aniversariantes da semana");
    expect(sendOrigin({ campaign_id: null, reason: null }, null)).toBe("Enviada pelo Radar");
  });
});

describe("R5: telas e menus", () => {
  it("menu: o Radar tem 'Lembretes da equipe' (mesmo endereço) e Marketing Digital ganha 'Fila de envios'", () => {
    const r = items("radar").find((i) => i.label === "Lembretes da equipe");
    expect(r?.href).toBe("/radar?aba=fila");
    expect(items("radar").map((i) => i.label)).not.toContain("Fila de mensagens");
    expect(items("marketing").find((i) => i.label === "Fila de envios")?.href).toBe("/campanhas/fila");
    const nav = src("src/components/client-nav.tsx");
    expect(nav).toContain('href: "/campanhas/fila", label: "Fila de envios", parent: "Marketing Digital"');
    expect(nav).toContain('label: "Lembretes da equipe", parent: "Radar"');
  });
  it("Radar: só lembretes (contato_equipe), com link para a Fila de envios para quem tem Marketing Digital", () => {
    const radar = src("src/app/c/[slug]/radar/page.tsx");
    expect(radar).toContain('.eq("kind", "contato_equipe")');
    expect(radar).toContain('title="Lembretes da equipe"');
    expect(radar).toContain("/campanhas/fila");
    expect(radar).toContain('canSends={hasPerm(perms, "campanhas")}');
    expect(radar).not.toContain("Mensagem da IA");
  });
  it("Fila de envios: só mensagens da IA, com a campanha de cada uma, e Cancelar só para quem tem o Radar", () => {
    const page = src("src/app/c/[slug]/campanhas/fila/page.tsx");
    expect(page).toContain('.eq("kind", "mensagem_ia")');
    expect(page).toContain("sendOrigin(t, names.get(t.campaign_id) ?? null)");
    expect(page).toContain('const canCancel = hasPerm(perms, "radar")');
    expect(page).toContain("{t.status === \"fila\" && canCancel && (");
    expect(page).toContain('value="campanhas/fila"');
  });
});
