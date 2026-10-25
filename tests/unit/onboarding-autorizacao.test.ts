// Onboarding Inteligente (F1), fatia 3: o núcleo puro da autorização do dono (src/lib/onboarding-auth.ts). Regra: o dono preenche e confirma; gerente e equipe Naya só com
// autorização registrada, com escopo e validade, revogável. Relógio injetado: nenhum teste depende da hora de hoje.
import { describe, expect, it } from "vitest";
import { activeGrants, addGrant, AUTH_DEFAULT_DAYS, AUTH_MAX_DAYS, AUTH_MAX_ENTRIES, can, type Grant, parseGrants, revokeGrant } from "@/lib/onboarding-auth";

const DONO = "11111111-1111-4111-8111-111111111111";
const GERENTE = "22222222-2222-4222-8222-222222222222";
const EQUIPE = "33333333-3333-4333-8333-333333333333";
const OUTRO = "44444444-4444-4444-8444-444444444444";
const NOW = new Date("2026-10-24T12:00:00.000Z");
const DAY = 86400000;
let n = 0;
const id = () => `g${++n}`;
const dar = (grants: Grant[], granteeUserId: string, scopes: string[], extra: Partial<{ expiresAt: string; granteeKind: "gerente" | "equipe_naya" }> = {}, now = NOW) =>
  addGrant(grants, DONO, { granteeUserId, granteeKind: extra.granteeKind ?? "gerente", scopes, expiresAt: extra.expiresAt }, now, id);
const ok = <T,>(r: { ok: true; value: T } | { ok: false; error: string }) => { if (!r.ok) throw new Error(r.error); return r.value; };

describe("conceder", () => {
  it("cria a autorização nominal, com escopo, quem concedeu, quando e validade padrão de 7 dias", () => {
    const { grant, grants } = ok(dar([], GERENTE, ["aplicar", "preencher", "preencher"]));
    expect(grants).toHaveLength(1);
    expect(grant).toMatchObject({ grantee_user_id: GERENTE, grantee_kind: "gerente", granted_by: DONO, granted_at: NOW.toISOString() });
    expect(grant.scopes).toEqual(["preencher", "aplicar"]); // sem repetição, na ordem canônica
    expect(Date.parse(grant.expires_at) - NOW.getTime()).toBe(AUTH_DEFAULT_DAYS * DAY);
  });
  it("recusa escopo vazio ou desconhecido, pessoa inválida, o dono se autorizando e tipo inválido", () => {
    expect(dar([], GERENTE, [])).toMatchObject({ ok: false });
    expect(dar([], GERENTE, ["aplicar", "apagar_tudo"])).toMatchObject({ ok: false, error: "Permissão inválida." });
    expect(dar([], "nao-e-uuid", ["preencher"])).toMatchObject({ ok: false, error: "Pessoa inválida." });
    expect(dar([], DONO, ["preencher"])).toMatchObject({ ok: false });
    expect(dar([], GERENTE, ["preencher"], { granteeKind: "admin" as never })).toMatchObject({ ok: false });
  });
  it("a validade é obrigatória, futura e no máximo 30 dias", () => {
    expect(dar([], GERENTE, ["preencher"], { expiresAt: "ontem" })).toMatchObject({ ok: false });
    expect(dar([], GERENTE, ["preencher"], { expiresAt: new Date(NOW.getTime() - 1).toISOString() })).toMatchObject({ ok: false });
    expect(dar([], GERENTE, ["preencher"], { expiresAt: NOW.toISOString() })).toMatchObject({ ok: false }); // agora = vencida
    expect(dar([], GERENTE, ["preencher"], { expiresAt: new Date(NOW.getTime() + (AUTH_MAX_DAYS + 1) * DAY).toISOString() })).toMatchObject({ ok: false });
    expect(dar([], GERENTE, ["preencher"], { expiresAt: new Date(NOW.getTime() + AUTH_MAX_DAYS * DAY).toISOString() })).toMatchObject({ ok: true });
  });
  it("uma autorização ativa por pessoa: a nova substitui a anterior, que fica no histórico como substituída", () => {
    const a = ok(dar([], GERENTE, ["preencher"]));
    const b = ok(dar(a.grants, GERENTE, ["preencher", "aplicar"]));
    expect(b.grants).toHaveLength(2);
    expect(b.grants[0]).toMatchObject({ revoked_reason: "substituida", revoked_by: DONO });
    expect(activeGrants(b.grants, NOW).map((g) => g.scopes)).toEqual([["preencher", "aplicar"]]);
    expect(can(b.grants, GERENTE, false, "aplicar", NOW)).toBe(true);
  });
  it("não passa do limite de entradas: descarta encerradas antigas e nunca uma ativa", () => {
    let grants: Grant[] = [];
    for (let i = 0; i < AUTH_MAX_ENTRIES + 10; i++) { // sempre a mesma pessoa: cada concessão encerra a anterior
      grants = ok(dar(grants, GERENTE, ["preencher"])).grants;
    }
    expect(grants.length).toBeLessThanOrEqual(AUTH_MAX_ENTRIES);
    expect(activeGrants(grants, NOW)).toHaveLength(1);
    // com 50 pessoas diferentes ativas, a 51ª é recusada em vez de derrubar uma ativa
    const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    let cheio: Grant[] = [];
    for (let i = 1; i <= AUTH_MAX_ENTRIES; i++) cheio = ok(dar(cheio, uuid(i), ["preencher"])).grants;
    expect(dar(cheio, uuid(999), ["preencher"])).toMatchObject({ ok: false });
    expect(activeGrants(cheio, NOW)).toHaveLength(AUTH_MAX_ENTRIES);
  });
});

describe("conferir (can)", () => {
  const g = ok(dar(ok(dar([], GERENTE, ["preencher", "aplicar"])).grants, EQUIPE, ["preencher"], { granteeKind: "equipe_naya" })).grants;
  it("o dono pode tudo, sem autorização", () => {
    for (const s of ["preencher", "aplicar", "confirmar_reforcados"] as const) expect(can([], DONO, true, s, NOW), s).toBe(true);
  });
  it("quem tem autorização ativa pode só o que o escopo diz", () => {
    expect(can(g, GERENTE, false, "preencher", NOW)).toBe(true);
    expect(can(g, GERENTE, false, "aplicar", NOW)).toBe(true);
    expect(can(g, GERENTE, false, "confirmar_reforcados", NOW)).toBe(false);
    expect(can(g, EQUIPE, false, "preencher", NOW)).toBe(true);
    expect(can(g, EQUIPE, false, "aplicar", NOW)).toBe(false);
  });
  it("sem autorização, ninguém pode: nem outra pessoa, nem alguém com o mesmo tipo", () => {
    expect(can(g, OUTRO, false, "preencher", NOW)).toBe(false);
    expect(can([], GERENTE, false, "preencher", NOW)).toBe(false);
  });
  it("vencida ou revogada deixa de valer, e o instante exato do vencimento já não vale", () => {
    const venc = new Date(Date.parse(g[0].expires_at));
    expect(can(g, GERENTE, false, "preencher", new Date(venc.getTime() - 1))).toBe(true);
    expect(can(g, GERENTE, false, "preencher", venc)).toBe(false);
    expect(can(g, GERENTE, false, "preencher", new Date(venc.getTime() + 1))).toBe(false);
    const rev = ok(revokeGrant(g, DONO, g[0].id, NOW));
    expect(can(rev, GERENTE, false, "preencher", NOW)).toBe(false);
    expect(can(rev, EQUIPE, false, "preencher", NOW)).toBe(true); // a outra pessoa não é afetada
  });
});

describe("revogar", () => {
  it("marca quem revogou e quando; recusa id desconhecido e revogar duas vezes", () => {
    const { grants, grant } = ok(dar([], GERENTE, ["preencher"]));
    const r = ok(revokeGrant(grants, DONO, grant.id, NOW));
    expect(r[0]).toMatchObject({ revoked_at: NOW.toISOString(), revoked_by: DONO, revoked_reason: "revogada" });
    expect(revokeGrant(r, DONO, grant.id, NOW)).toMatchObject({ ok: false, error: "Essa autorização já foi revogada." });
    expect(revokeGrant(r, DONO, "nao-existe", NOW)).toMatchObject({ ok: false, error: "Autorização não encontrada." });
  });
});

describe("ler o jsonb com desconfiança", () => {
  it("entrada fora do formato nunca vira autorização", () => {
    const boa = ok(dar([], GERENTE, ["aplicar"])).grant;
    const lixo = [
      null, 1, "x", [], {}, { ...boa, scopes: [] }, { ...boa, scopes: ["tudo"] }, { ...boa, grantee_kind: "root" }, { ...boa, grantee_user_id: "123" },
      { ...boa, expires_at: "amanhã" }, { ...boa, granted_at: undefined }, { ...boa, id: 7 },
    ];
    expect(parseGrants(lixo)).toEqual([]);
    expect(parseGrants("[]")).toEqual([]);
    expect(parseGrants({ 0: boa })).toEqual([]);
    expect(parseGrants([boa, ...lixo])).toEqual([boa]);
  });
  it("uma autorização de escopo inventado, escrita à mão no banco, é ignorada (o gerente não ganha poder)", () => {
    const forjada = { id: "x", grantee_user_id: GERENTE, grantee_kind: "gerente", scopes: ["preencher", "aplicar", "super_admin"], granted_by: GERENTE, granted_at: NOW.toISOString(), expires_at: new Date(NOW.getTime() + DAY).toISOString() };
    expect(can(parseGrants([forjada]), GERENTE, false, "aplicar", NOW)).toBe(false);
  });
});
