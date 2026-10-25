// Onboarding Inteligente (F1), fatia 3: a camada de dados da sessão e da autorização. O banco é falso, mas APLICA os filtros de verdade (eq, in, versão otimista),
// então o teste prova quem pode e quem não pode, e que nada é gravado quando a regra recusa. As regras vêm do banco a cada chamada, não do chamador.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/onboarding-sessions-data";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const CLIENTE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OUTRA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DONO = "11111111-1111-4111-8111-111111111111";
const GERENTE = "22222222-2222-4222-8222-222222222222";
const SEM_CEREBRO = "55555555-5555-4555-8555-555555555555";
const EQUIPE = "33333333-3333-4333-8333-333333333333";
const FORA = "66666666-6666-4666-8666-666666666666";
const NOW = new Date("2026-10-24T12:00:00.000Z");
type Row = Record<string, unknown>;

// Banco em memória: tabelas = arrays de linhas. Implementa só o que a camada de dados usa.
function fakeDb(tables: Record<string, Row[]>) {
  const log: { table: string; op: string; payload?: Row }[] = [];
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    const run = () => {
      const rows = (tables[table] ??= []);
      if (op === "insert") { const row = { id: `novo-${rows.length + 1}`, status: "rascunho", answers: {}, authorizations: [], privacy_notice_version: null, privacy_notice_ack_by: null, privacy_notice_ack_at: null, updated_at: "2026-10-01T00:00:00.000Z", ...payload }; rows.push(row); log.push({ table, op, payload }); return [row]; }
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "update") { log.push({ table, op, payload }); for (const r of hit) Object.assign(r, payload); }
      return hit;
    };
    const q: Record<string, unknown> = {
      select: () => q, insert: (p: Row) => { op = "insert"; payload = p; return q; }, update: (p: Row) => { op = "update"; payload = p; return q; },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return q; },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    };
    return q;
  };
  return { db: { from } as never, tables, log };
}

const sessao = (extra: Row = {}): Row => ({ id: "s1", client_id: CLIENTE, template_key: "academia", status: "rascunho", answers: {}, authorizations: [], privacy_notice_version: null, privacy_notice_ack_by: null, privacy_notice_ack_at: null, updated_at: "2026-10-24T10:00:00.000Z", ...extra });
const base = () => fakeDb({
  roles: [
    { id: "r-dono", client_id: CLIENTE, is_owner: true, perms: [] },
    { id: "r-ger", client_id: CLIENTE, is_owner: false, perms: ["cerebro", "clientes"] },
    { id: "r-rec", client_id: CLIENTE, is_owner: false, perms: ["conversas"] },
    { id: "r-outra", client_id: OUTRA, is_owner: true, perms: [] },
  ],
  members: [
    { client_id: CLIENTE, user_id: DONO, role_id: "r-dono" }, { client_id: CLIENTE, user_id: GERENTE, role_id: "r-ger" },
    { client_id: CLIENTE, user_id: SEM_CEREBRO, role_id: "r-rec" }, { client_id: OUTRA, user_id: FORA, role_id: "r-outra" },
  ],
  naya_staff: [{ user_id: EQUIPE }],
  onboarding_sessions: [sessao()],
});
const lib = () => import("@/lib/onboarding-sessions-data");
const atual = (t: Record<string, Row[]>) => t.onboarding_sessions[0] as unknown as Session;
const dar = async (f: ReturnType<typeof base>, quem: string, para: string, kind: "gerente" | "equipe_naya", scopes: string[]) =>
  (await lib()).grantAuthorization(f.db, atual(f.tables), quem, { granteeUserId: para, granteeKind: kind, scopes }, NOW);

let f: ReturnType<typeof base>;
beforeEach(() => { f = base(); });

describe("quem é quem vem do banco", () => {
  it("dono, gerente com cerebro, membro sem cerebro, equipe Naya e gente de fora", async () => {
    const { memberRole, isNayaStaff } = await lib();
    expect(await memberRole(f.db, CLIENTE, DONO)).toEqual({ isOwner: true, hasCerebro: true });
    expect(await memberRole(f.db, CLIENTE, GERENTE)).toEqual({ isOwner: false, hasCerebro: true });
    expect(await memberRole(f.db, CLIENTE, SEM_CEREBRO)).toEqual({ isOwner: false, hasCerebro: false });
    expect(await memberRole(f.db, CLIENTE, FORA)).toBeNull(); // dono de OUTRA empresa não é nada aqui
    expect(await isNayaStaff(f.db, EQUIPE)).toBe(true);
    expect(await isNayaStaff(f.db, DONO)).toBe(false);
  });
});

describe("conceder", () => {
  it("o dono autoriza um gerente com cerebro; fica gravado com versão", async () => {
    const r = await dar(f, DONO, GERENTE, "gerente", ["preencher", "aplicar"]);
    expect(r.ok).toBe(true);
    const gravado = f.tables.onboarding_sessions[0].authorizations as Row[];
    expect(gravado).toHaveLength(1);
    expect(gravado[0]).toMatchObject({ grantee_user_id: GERENTE, granted_by: DONO, scopes: ["preencher", "aplicar"] });
    expect(f.tables.onboarding_sessions[0].updated_at).toBe(NOW.toISOString());
  });
  it("o dono autoriza a equipe Naya, que precisa estar de fato em naya_staff", async () => {
    expect((await dar(f, DONO, EQUIPE, "equipe_naya", ["preencher"])).ok).toBe(true);
    expect(await dar(base(), DONO, GERENTE, "equipe_naya", ["preencher"])).toMatchObject({ ok: false, error: "Essa pessoa não é da equipe Naya." });
  });
  it("ninguém além do dono concede: nem gerente, nem equipe Naya, nem membro, nem gente de fora; nada é gravado", async () => {
    for (const quem of [GERENTE, EQUIPE, SEM_CEREBRO, FORA]) {
      const g = base();
      const r = await dar(g, quem, SEM_CEREBRO, "gerente", ["preencher"]);
      expect(r, quem).toMatchObject({ ok: false, error: "Só o dono da empresa pode autorizar." });
      expect(g.log.filter((l) => l.op === "update"), quem).toHaveLength(0);
    }
  });
  it("um gerente que já foi autorizado, mesmo com todos os escopos, não consegue autorizar outra pessoa nem a equipe Naya", async () => {
    await dar(f, DONO, GERENTE, "gerente", ["preencher", "aplicar", "confirmar_reforcados"]);
    const { grantAuthorization } = await lib();
    // alvos diferentes dele mesmo: a recusa tem de vir da regra "só o dono", não de uma validação de forma
    const equipe = await grantAuthorization(f.db, atual(f.tables), GERENTE, { granteeUserId: EQUIPE, granteeKind: "equipe_naya", scopes: ["aplicar"] }, NOW);
    expect(equipe).toMatchObject({ ok: false, error: "Só o dono da empresa pode autorizar." });
    const outro = await grantAuthorization(f.db, atual(f.tables), GERENTE, { granteeUserId: DONO, granteeKind: "gerente", scopes: ["aplicar"] }, NOW);
    expect(outro).toMatchObject({ ok: false, error: "Só o dono da empresa pode autorizar." });
    expect((f.tables.onboarding_sessions[0].authorizations as Row[])).toHaveLength(1);
  });
  it("só autoriza gerente da própria empresa e com cerebro", async () => {
    expect(await dar(f, DONO, SEM_CEREBRO, "gerente", ["preencher"])).toMatchObject({ ok: false, error: "Essa pessoa precisa ter a permissão do Cérebro da IA." });
    expect(await dar(f, DONO, FORA, "gerente", ["preencher"])).toMatchObject({ ok: false, error: "Essa pessoa não faz parte da empresa." });
    expect(f.log.filter((l) => l.op === "update")).toHaveLength(0);
  });
  it("se a sessão mudou no meio do caminho, não grava e pede para tentar de novo", async () => {
    const velha = { ...atual(f.tables) };
    f.tables.onboarding_sessions[0].updated_at = "2026-10-24T11:00:00.000Z"; // alguém mexeu depois de lermos
    const r = await (await lib()).grantAuthorization(f.db, velha, DONO, { granteeUserId: GERENTE, granteeKind: "gerente", scopes: ["preencher"] }, NOW);
    expect(r).toMatchObject({ ok: false });
    expect(f.tables.onboarding_sessions[0].authorizations).toEqual([]);
  });
});

describe("revogar", () => {
  it("o dono revoga; o gerente autorizado não revoga", async () => {
    const r = await dar(f, DONO, GERENTE, "gerente", ["preencher"]);
    if (!r.ok) throw new Error(r.error);
    const { revokeAuthorization } = await lib();
    expect(await revokeAuthorization(f.db, atual(f.tables), GERENTE, r.value.id, NOW)).toMatchObject({ ok: false });
    expect((f.tables.onboarding_sessions[0].authorizations as Row[])[0].revoked_at).toBeUndefined();
    expect((await revokeAuthorization(f.db, atual(f.tables), DONO, r.value.id, new Date(NOW.getTime() + 1000))).ok).toBe(true);
    expect((f.tables.onboarding_sessions[0].authorizations as Row[])[0].revoked_at).toBeDefined();
  });
});

describe("pode agir (canAct)", () => {
  it("o dono sempre; gerente e equipe só com autorização ativa e com a condição de base", async () => {
    const { canAct } = await lib();
    expect(await canAct(f.db, atual(f.tables), DONO, "aplicar", NOW)).toBe(true);
    expect(await canAct(f.db, atual(f.tables), GERENTE, "preencher", NOW)).toBe(false); // ter cerebro não basta
    expect(await canAct(f.db, atual(f.tables), EQUIPE, "preencher", NOW)).toBe(false); // ser da equipe Naya não basta
    await dar(f, DONO, GERENTE, "gerente", ["preencher"]);
    await dar(f, DONO, EQUIPE, "equipe_naya", ["preencher", "aplicar"]);
    expect(await canAct(f.db, atual(f.tables), GERENTE, "preencher", NOW)).toBe(true);
    expect(await canAct(f.db, atual(f.tables), GERENTE, "aplicar", NOW)).toBe(false);
    expect(await canAct(f.db, atual(f.tables), EQUIPE, "aplicar", NOW)).toBe(true);
    expect(await canAct(f.db, atual(f.tables), GERENTE, "preencher", new Date(NOW.getTime() + 8 * 86400000))).toBe(false); // venceu
  });
  it("a condição de base é conferida de novo: gerente que perdeu o cerebro ou saiu da empresa deixa de poder, mesmo com autorização", async () => {
    await dar(f, DONO, GERENTE, "gerente", ["preencher"]);
    const { canAct } = await lib();
    f.tables.members.find((m) => m.user_id === GERENTE)!.role_id = "r-rec"; // trocaram o perfil dele
    expect(await canAct(f.db, atual(f.tables), GERENTE, "preencher", NOW)).toBe(false);
    f.tables.members.splice(f.tables.members.findIndex((m) => m.user_id === GERENTE), 1); // saiu da empresa
    expect(await canAct(f.db, atual(f.tables), GERENTE, "preencher", NOW)).toBe(false);
  });
  it("a equipe Naya autorizada que deixou a equipe deixa de poder", async () => {
    await dar(f, DONO, EQUIPE, "equipe_naya", ["preencher"]);
    f.tables.naya_staff.length = 0;
    expect(await (await lib()).canAct(f.db, atual(f.tables), EQUIPE, "preencher", NOW)).toBe(false);
  });
  it("a autorização de uma sessão de outra empresa não vale aqui (a sessão decide, e o papel é da empresa da sessão)", async () => {
    await dar(f, DONO, GERENTE, "gerente", ["preencher"]);
    const { canAct } = await lib();
    expect(await canAct(f.db, { ...atual(f.tables), client_id: OUTRA }, GERENTE, "preencher", NOW)).toBe(false);
  });
});

describe("aviso de privacidade", () => {
  it("registra quem leu, quando e qual versão; só quem pode preencher", async () => {
    const { acknowledgePrivacyNotice } = await lib();
    expect(await acknowledgePrivacyNotice(f.db, atual(f.tables), GERENTE, "2026-10-v1", NOW)).toMatchObject({ ok: false });
    expect(f.tables.onboarding_sessions[0].privacy_notice_ack_by).toBeNull();
    const r = await acknowledgePrivacyNotice(f.db, atual(f.tables), DONO, "2026-10-v1", NOW);
    expect(r.ok).toBe(true);
    expect(f.tables.onboarding_sessions[0]).toMatchObject({ privacy_notice_version: "2026-10-v1", privacy_notice_ack_by: DONO, privacy_notice_ack_at: NOW.toISOString() });
  });
  it("gerente autorizado a preencher também registra; versão inválida é recusada; repetir a mesma leitura não regrava", async () => {
    const { acknowledgePrivacyNotice } = await lib();
    await dar(f, DONO, GERENTE, "gerente", ["preencher"]);
    expect(await acknowledgePrivacyNotice(f.db, atual(f.tables), GERENTE, "", NOW)).toMatchObject({ ok: false, error: "Versão do aviso inválida." });
    expect(await acknowledgePrivacyNotice(f.db, atual(f.tables), GERENTE, "x".repeat(41), NOW)).toMatchObject({ ok: false });
    expect((await acknowledgePrivacyNotice(f.db, atual(f.tables), GERENTE, "v1", NOW)).ok).toBe(true);
    const antes = f.log.length;
    expect((await acknowledgePrivacyNotice(f.db, atual(f.tables), GERENTE, "v1", NOW)).ok).toBe(true);
    expect(f.log.length).toBe(antes);
  });
});

describe("sessão", () => {
  it("cria a sessão em andamento se não houver; se já houver, devolve a mesma", async () => {
    const { ensureSession } = await lib();
    const g = fakeDb({ onboarding_sessions: [] });
    const nova = await ensureSession(g.db, CLIENTE, "academia", DONO);
    expect(nova).toMatchObject({ client_id: CLIENTE, template_key: "academia", status: "rascunho" });
    expect(g.log.filter((l) => l.op === "insert")[0].payload).toMatchObject({ created_by: DONO });
    expect((await ensureSession(g.db, CLIENTE, "academia", DONO))?.id).toBe(nova?.id);
    expect(g.tables.onboarding_sessions).toHaveLength(1);
  });
  it("sessão encerrada (aplicada ou descartada) não conta como em andamento", async () => {
    const { loadOpenSession } = await lib();
    const g = fakeDb({ onboarding_sessions: [sessao({ status: "aplicado" }), sessao({ id: "s2", status: "descartado" })] });
    expect(await loadOpenSession(g.db, CLIENTE, "academia")).toBeNull();
  });
});
