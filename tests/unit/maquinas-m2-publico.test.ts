// M2 (docs/DESENHO_RADAR_CAMPANHAS.md): o público da máquina de e-mail vem do Radar; "cadastrados nos últimos N dias" é condição do Radar.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { resolveAudienceWith } from "@/lib/audience-resolve";
import { applyConditions, describeConditions } from "@/lib/radar";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// Consulta simulada que só anota as chamadas.
const recorder = () => {
  const calls: unknown[][] = [];
  const q: Record<string, unknown> = {};
  for (const m of ["in", "overlaps", "eq", "gte", "lte", "lt"]) q[m] = (...a: unknown[]) => { calls.push([m, ...a]); return q; };
  return { q, calls };
};

describe("condição do Radar: cadastrados nos últimos / há mais de N dias", () => {
  it("nos últimos N dias = created_at >= agora - N dias; há mais de N dias = created_at < agora - N dias", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-28T12:00:00Z"));
    const a = recorder();
    applyConditions(a.q, { created_within_days: 7 });
    expect(a.calls).toEqual([["gte", "created_at", "2026-10-21T12:00:00.000Z"]]);
    const b = recorder();
    applyConditions(b.q, { created_before_days: 30 });
    expect(b.calls).toEqual([["lt", "created_at", "2026-09-28T12:00:00.000Z"]]);
    const c = recorder();
    applyConditions(c.q, { created_within_days: 0 }); // zero dias vale: só quem cadastrou agora
    expect(c.calls).toEqual([["gte", "created_at", "2026-10-28T12:00:00.000Z"]]);
    vi.useRealTimers();
  });
  it("sem a condição, nada é filtrado por data; a descrição fala dela", () => {
    const r = recorder();
    applyConditions(r.q, { visits_gte: 1 });
    expect(r.calls.some((c) => c.includes("created_at"))).toBe(false);
    expect(describeConditions({ created_within_days: 7 })).toBe("cadastrados nos últimos 7 dias");
    expect(describeConditions({ created_before_days: 90, tags_any: ["vip"] })).toBe("etiqueta: vip · cadastrados há mais de 90 dias");
  });
  it("o Radar oferece os dois campos ao criar um filtro e grava os dois", () => {
    const radar = src("src/app/c/[slug]/radar/page.tsx");
    expect(radar).toContain('name="created_within_days"');
    expect(radar).toContain('name="created_before_days"');
    const a = src("src/app/c/[slug]/actions.ts");
    expect(a).toContain('created_within_days: numVal(form, "created_within_days")');
    expect(a).toContain('created_before_days: numVal(form, "created_before_days")');
  });
});

describe("resolveAudienceWith (campanha e máquina de e-mail usam o mesmo)", () => {
  const dbWith = (filter: { name: string; conditions: unknown } | null) => {
    const seen: Record<string, unknown> = {};
    const chain = { select: () => chain, eq: (k: string, v: unknown) => { seen[k] = v; return chain; }, maybeSingle: async () => ({ data: filter }) };
    return { db: { from: (t: string) => { seen.table = t; return chain; } }, seen };
  };
  it("todos, lista pronta, etiquetas e condições guardadas", async () => {
    const { db } = dbWith(null);
    expect((await resolveAudienceWith(db, "e1", { type: "todos" }))?.label).toBe("Todos os contatos");
    expect((await resolveAudienceWith(db, "e1", { type: "lista", list: "sumiram" }))?.label).toBe("Radar: Clientes que sumiram");
    expect(await resolveAudienceWith(db, "e1", { type: "lista", list: "inventada" })).toBeNull();
    const r = recorder();
    (await resolveAudienceWith(db, "e1", { type: "etiquetas", tags: ["vip"] }))!.apply(r.q);
    expect(r.calls).toEqual([["overlaps", "tags", ["vip"]]]);
    expect((await resolveAudienceWith(db, "e1", { type: "novo", conditions: { created_within_days: 7 } }))?.label).toBe("Filtro: cadastrados nos últimos 7 dias");
  });
  it("filtro salvo: lido só da própria empresa; filtro apagado = público inexistente (ninguém, nunca todos)", async () => {
    const found = dbWith({ name: "VIP", conditions: { tags_any: ["vip"] } });
    const r = await resolveAudienceWith(found.db, "e1", { type: "filtro", filter_id: "f1" });
    expect(r?.label).toBe("Filtro salvo: VIP");
    expect(found.seen).toMatchObject({ table: "crm_filters", client_id: "e1", id: "f1" });
    expect(await resolveAudienceWith(dbWith(null).db, "e1", { type: "filtro", filter_id: "f1" })).toBeNull();
  });
});

describe("máquina de e-mail: telas e ação", () => {
  it("o formulário escolhe lista, filtro salvo, etiquetas ou todos; não tem mais campos de filtro próprios; tem o link para o Radar", () => {
    const f = src("src/components/email-machine-form.tsx");
    for (const v of ['value="todos"', 'value="lista"', 'value="filtro"', 'value="etiquetas"', 'value="manter"']) expect(f, v).toContain(v);
    expect(f).toContain("/radar#novo-filtro");
    for (const old of ["days_since_attendance_gte", "created_within_days", "pipeline_stage_in", "visits_gte", 'name="tags_any"']) expect(f, old).not.toContain(old);
  });
  it("a ação: público do Radar, filtro só da própria empresa, nunca um público 'novo' pelo formulário; 'manter' guarda o da máquina ou o do modelo (lido no servidor)", () => {
    const a = src("src/app/c/[slug]/maquinas/email-marketing/actions.ts");
    const fn = a.slice(a.indexOf("async function readAudience"), a.indexOf("async function readMachine"));
    expect(fn).toContain('str(form, "type", 20) === "manter"');
    expect(fn).toContain("if (current !== undefined) return machineAudience(current);");
    expect(fn).toContain('EMAIL_MACHINE_MODELS.find((m) => m.key === str(form, "modelo", 40))');
    expect(fn).toContain('audience.type === "novo"');
    expect(fn).toContain('.eq("id", audience.filter_id).eq("client_id", clientId)');
    expect(a).toContain("current.audience ?? {}"); // editar: 'manter' fica com o que já está
    expect(a).not.toContain("filtersFromForm");
  });
  it("as duas páginas passam as listas (sem as da Agenda quando ela está desligada), os filtros salvos e o 'manter' das máquinas antigas e dos modelos", () => {
    const nova = src("src/app/c/[slug]/maquinas/email-marketing/nova/page.tsx");
    expect(nova).toContain("lists={smartListsFor(agendaOff)}");
    expect(nova).toContain('from("crm_filters")');
    expect(nova).toContain("keep={model ? describeConditions(model.filters) : undefined}");
    const edit = src("src/app/c/[slug]/maquinas/email-marketing/[id]/page.tsx");
    expect(edit).toContain("lists={smartListsFor(agendaOff)}");
    expect(edit).toContain('keep={audience.type === "novo"');
    expect(edit).toContain("previewAudience(supabase, client.id, audience)");
  });
  it("o motor reconfere o público na hora e trata público apagado como 'ninguém'", () => {
    const m = src("src/lib/email-marketing.ts");
    expect(m).toContain("if (!resolved) return { contacts: [], total: 0 };");
    expect(m).toContain('return skip("O público da máquina não existe mais.");');
    expect(m).toContain("filters: audience");
  });
});

describe("migration e plano", () => {
  it("a view ganha só created_at, no fim, e o texto das outras colunas é o de antes", () => {
    const up = src("supabase/migrations/20261214000022_contact_crm_created_at.sql");
    const old = src("supabase/migrations/20261214000012_d2_visao_porteiro_agenda.sql");
    expect(up).toContain("    visit_count AS visits,\n    created_at\n   FROM calc;");
    const body = (s: string) => s.slice(s.indexOf("WITH base AS ("), s.indexOf("FROM calc", s.indexOf("WITH base AS (")));
    expect(body(up).replace("    visit_count AS visits,\n    created_at\n   ", "    visit_count AS visits\n   ")).toBe(body(old));
  });
});
