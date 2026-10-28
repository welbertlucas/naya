// Condições do EVO no Radar e no público das campanhas (H1 e H2 do desenho do conector EVO).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { audienceUsesDebt, DEBT_AUDIENCE_MESSAGE } from "@/lib/audience-resolve";
import type { Audience } from "@/lib/campaign-audience";
import { applyConditions, conditionsUseDebt, conditionsUseEvo, describeConditions } from "@/lib/radar";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const recorder = () => {
  const calls: unknown[][] = [];
  const q: Record<string, unknown> = {};
  for (const m of ["in", "overlaps", "eq", "gte", "lte", "lt"]) q[m] = (...a: unknown[]) => { calls.push([m, ...a]); return q; };
  return { q, calls };
};
const calls = (c: Parameters<typeof applyConditions>[1]) => { const r = recorder(); applyConditions(r.q, c); return r.calls; };

describe("applyConditions: colunas do EVO da view", () => {
  it("situação ativo/inativo usa evo_ativo (inativo é false, não 'nulo')", () => {
    expect(calls({ evo_active: true })).toEqual([["eq", "evo_ativo", true]]);
    expect(calls({ evo_active: false })).toEqual([["eq", "evo_ativo", false]]);
  });
  it("contrato vence em até N dias: de hoje em diante (não pega contrato que já acabou) até N", () => {
    expect(calls({ evo_contract_days_lte: 7 })).toEqual([["gte", "evo_dias_contrato", 0], ["lte", "evo_dias_contrato", 7]]);
  });
  it("sem passagem há N dias ou mais; devendo no EVO; zero dias vale", () => {
    expect(calls({ evo_days_since_access_gte: 14 })).toEqual([["gte", "evo_dias_sem_passagem", 14]]);
    expect(calls({ evo_days_since_access_gte: 0 })).toEqual([["gte", "evo_dias_sem_passagem", 0]]);
    expect(calls({ evo_debt: true })).toEqual([["eq", "evo_devendo", true]]);
  });
  it("sem a condição, nada do EVO é filtrado ('devendo' false não vira filtro)", () => {
    expect(calls({ visits_gte: 1 }).some((c) => String(c[1]).startsWith("evo_"))).toBe(false);
    expect(calls({ evo_debt: false })).toEqual([]);
  });
  it("as condições combinam entre si e com as do Radar", () => {
    expect(calls({ evo_active: true, evo_days_since_access_gte: 14, tags_any: ["vip"] })).toEqual([["overlaps", "tags", ["vip"]], ["eq", "evo_ativo", true], ["gte", "evo_dias_sem_passagem", 14]]);
  });
});

describe("descrição e classificação", () => {
  it("o filtro salvo fala de cada condição do EVO", () => {
    expect(describeConditions({ evo_active: true })).toBe("aluno ativo no EVO");
    expect(describeConditions({ evo_active: false })).toBe("aluno inativo no EVO");
    expect(describeConditions({ evo_contract_days_lte: 7, evo_days_since_access_gte: 14 })).toBe("contrato vence em até 7 dias · sem passagem há 14+ dias");
    expect(describeConditions({ evo_debt: true })).toBe("devendo no EVO");
  });
  it("conditionsUseEvo e conditionsUseDebt", () => {
    expect(conditionsUseEvo({})).toBe(false);
    expect(conditionsUseEvo({ evo_active: false })).toBe(true);
    expect(conditionsUseEvo({ evo_days_since_access_gte: 0 })).toBe(true);
    expect(conditionsUseDebt({ evo_debt: true })).toBe(true);
    expect(conditionsUseDebt({ evo_debt: false, evo_active: true })).toBe(false);
  });
});

describe("público de campanha e de máquina de e-mail não pode ser 'Devendo no EVO' (G4: cobrança só pela tela de Cobranças)", () => {
  const dbWith = (conditions: unknown) => {
    const seen: Record<string, unknown> = {};
    const chain = { select: () => chain, eq: (k: string, v: unknown) => { seen[k] = v; return chain; }, maybeSingle: async () => ({ data: conditions ? { conditions } : null }) };
    return { db: { from: vi.fn(() => chain) }, seen };
  };
  it("filtro salvo com a dívida é recusado; sem ela, ou apagado, não; só da própria empresa; listas, etiquetas e todos nunca", async () => {
    const com = dbWith({ evo_debt: true, evo_active: true });
    expect(await audienceUsesDebt(com.db, "e1", { type: "filtro", filter_id: "f1" })).toBe(true);
    expect(com.seen).toMatchObject({ client_id: "e1", id: "f1" });
    expect(await audienceUsesDebt(dbWith({ evo_active: true }).db, "e1", { type: "filtro", filter_id: "f1" })).toBe(false);
    expect(await audienceUsesDebt(dbWith(null).db, "e1", { type: "filtro", filter_id: "f1" })).toBe(false);
    for (const a of [{ type: "todos" }, { type: "lista", list: "sumiram" }, { type: "etiquetas", tags: ["x"] }] satisfies Audience[]) expect(await audienceUsesDebt(dbWith({ evo_debt: true }).db, "e1", a)).toBe(false);
    expect(await audienceUsesDebt(dbWith(null).db, "e1", { type: "novo", conditions: { evo_debt: true } })).toBe(true);
    expect(await audienceUsesDebt(dbWith(null).db, "e1", null)).toBe(false);
  });
  it("a trava está nos três caminhos: escolher o público, disparar a campanha e salvar a máquina de e-mail", () => {
    const camp = src("src/app/c/[slug]/campanhas/criador/actions.ts");
    expect(camp.match(/audienceUsesDebt\(supabase, client\.id,/g)).toHaveLength(2);
    expect(camp).toContain("DEBT_AUDIENCE_MESSAGE");
    expect(src("src/app/c/[slug]/maquinas/email-marketing/actions.ts")).toContain("audienceUsesDebt(supabase, clientId, audience)");
    expect(DEBT_AUDIENCE_MESSAGE).toContain("tela de Cobranças");
  });
});

describe("tela e ação do filtro", () => {
  const radar = src("src/app/c/[slug]/radar/page.tsx");
  it("os campos do EVO só aparecem nas empresas com conector, e a dívida só para quem tem campanhas", () => {
    expect(radar).toContain('from("evo_connectors").select("id", { count: "exact", head: true }).eq("client_id", client.id)');
    expect(radar).toContain('evo={{ on: hasEvo, debt: hasPerm(perms, "campanhas") }}');
    expect(radar).toContain("{evo.on && (");
    expect(radar).toContain("{evo.debt && <label");
    for (const n of ["evo_active", "evo_contract_days_lte", "evo_days_since_access_gte", "evo_debt"]) expect(radar, n).toContain(`name="${n}"`);
  });
  it("saveFilter confere a permissão de campanhas no servidor antes de gravar a dívida e limita os dias", () => {
    const a = src("src/app/c/[slug]/actions.ts");
    const fn = a.slice(a.indexOf("export async function saveFilter"), a.indexOf("export async function deleteFilter"));
    expect(fn).toContain('perm: "campanhas"');
    expect(fn).toContain('evo_debt: canDebt && form.get("evo_debt") === "on" ? true : undefined');
    expect(fn).toContain("n >= 0 && n <= 3650");
    expect(fn).toContain('evoActive === "ativo" ? true : evoActive === "inativo" ? false : undefined');
  });
});

describe("migration e plano", () => {
  const up = src("supabase/migrations/20261214000024_evo_condicoes_radar.sql");
  it("duas portarias: membros para radar, clientes e campanhas; dívida só para campanhas; a view lê delas", () => {
    expect(up).toContain("select perm_clients('radar') union select perm_clients('clientes') union select perm_clients('campanhas')");
    expect(up).toMatch(/evo_debt_clients\(\) returns setof uuid[\s\S]*?select perm_clients\('campanhas'\)/);
    expect(up).toContain("create view private.evo_members_gate with (security_invoker = false)");
    expect(up).toContain("create view private.evo_debtors_gate with (security_invoker = false)");
    expect(up).toContain("ep.kind = 'evo'");
    expect(up).toContain("FROM private.evo_debtors_gate d");
    expect(up).toContain("FROM private.evo_members_gate g");
  });
  it("as colunas novas ficam no fim e a view continua security_invoker", () => {
    expect(up).toContain("create or replace view public.contact_crm with (security_invoker = true)");
    expect(up).toContain("    created_at,\n    evo_active AS evo_ativo,");
    expect(up.trimEnd().endsWith("evo_debt AS evo_devendo\n   FROM calc;")).toBe(true);
  });
});
