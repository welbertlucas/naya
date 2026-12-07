// Onboarding Inteligente (F1), fatia 6: o serviço que liga a biblioteca ao app (src/lib/onboarding-service.ts). Banco falso com filtros reais, duas conexões (servidor e usuário).
// Prova o fluxo ponta a ponta e as regras de quem pode o quê, inclusive que a visão não vaza para quem não pode ler a tabela.
import { describe, expect, it, vi } from "vitest";
import type { Deps } from "@/lib/onboarding-proposal-ai";
import type { Ctx } from "@/lib/onboarding-service";
import { fakeTables, type Row } from "../support/fake-db";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const CLIENTE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DONO = "11111111-1111-4111-8111-111111111111";
const GERENTE = "22222222-2222-4222-8222-222222222222";
const EQUIPE = "33333333-3333-4333-8333-333333333333";
const RECEPCAO = "44444444-4444-4444-8444-444444444444";
const OUTRO = "55555555-5555-4555-8555-555555555555";
const NOW = new Date("2026-10-24T12:00:00.000Z");
const svc = () => import("@/lib/onboarding-service");

function montar(opts: { segment?: string; sessao?: boolean; brain?: Row[]; offerings?: Row[]; failRead?: (t: string) => boolean } = {}) {
  const f = fakeTables({
    roles: [{ id: "r-dono", client_id: CLIENTE, is_owner: true, perms: [] }, { id: "r-ger", client_id: CLIENTE, is_owner: false, perms: ["cerebro"] }, { id: "r-rec", client_id: CLIENTE, is_owner: false, perms: ["conversas"] }],
    members: [{ client_id: CLIENTE, user_id: DONO, role_id: "r-dono", email: "dono@exemplo.com", name: "Dona Ana" }, { client_id: CLIENTE, user_id: GERENTE, role_id: "r-ger", email: "gerente@exemplo.com", name: "Gerente Beto" }, { client_id: CLIENTE, user_id: RECEPCAO, role_id: "r-rec", email: "recepcao@exemplo.com" }],
    naya_staff: [{ user_id: EQUIPE }],
    brain_items: opts.brain ?? [], offerings: opts.offerings ?? [],
    onboarding_sessions: opts.sessao ? [{ id: "s0", client_id: CLIENTE, template_key: "academia", status: "rascunho", answers: {}, authorizations: [], privacy_notice_version: null, privacy_notice_ack_by: null, privacy_notice_ack_at: null, updated_at: "2026-10-24T10:00:00.000Z", proposal: null, applied: null, cost_micros: 0, ai_provider: null }] : [],
  }, { failRead: opts.failRead, defaults: { onboarding_sessions: { status: "rascunho", answers: {}, authorizations: [], privacy_notice_version: null, privacy_notice_ack_by: null, privacy_notice_ack_at: null, proposal: null, applied: null, cost_micros: 0, ai_provider: null }, brain_items: { approved: true } } });
  const admin = f.client("admin") as never, user = f.client("user") as never;
  const ctx = (userId: string, extra: Partial<Ctx> = {}): Ctx => ({ admin, user, userId, client: { id: CLIENTE, slug: "academia-exemplo", name: "Academia Exemplo", segment: opts.segment ?? "academia" }, now: NOW, ...extra });
  const sessao = () => f.tables.onboarding_sessions[0];
  return { ...f, ctx, sessao };
}
// Atalhos: a sessão pronta (iniciada pelo dono, com o aviso lido).
async function pronta(opts: Parameters<typeof montar>[0] = {}) {
  const m = montar(opts); const s = await svc();
  await s.start(m.ctx(DONO)); await s.acknowledge(m.ctx(DONO));
  return { m, s };
}
const triagemToda = async (m: ReturnType<typeof montar>, s: Awaited<ReturnType<typeof svc>>, quem = DONO, valores: Record<string, string> = {}) => {
  for (const [id, v] of Object.entries({ S1: "funcionando", S2: "sim", S3: "sim", S4: "sim", S5: "sim", ...valores })) { const r = await s.answer(m.ctx(quem), { kind: "triage", id, value: v }); if (!r.ok) throw new Error(r.error); }
};
const grant = (user: string, kind: "gerente" | "equipe_naya", scopes: string[]) => ({ id: `g-${kind}`, grantee_user_id: user, grantee_kind: kind, scopes, granted_by: DONO, granted_at: NOW.toISOString(), expires_at: "2026-10-30T12:00:00.000Z" });

describe("disponibilidade", () => {
  it("só existe para segmento com modelo (academia); os outros recebem um aviso", async () => {
    const s = await svc();
    expect(await s.getView(montar({ segment: "clinica" }).ctx(DONO))).toEqual({ available: false, reason: "Ainda não há onboarding para este tipo de empresa." });
  });
  it("sem a tabela no banco (migration ainda não aplicada), responde \"indisponível\" em vez de errar", async () => {
    const s = await svc();
    const m = montar({ failRead: (t) => t === "onboarding_sessions" });
    expect(await s.getView(m.ctx(DONO))).toMatchObject({ available: false, reason: "O onboarding ainda não está disponível." });
    expect(await s.start(m.ctx(DONO))).toEqual({ ok: false, error: "O onboarding ainda não está disponível." });
    expect(m.log).toHaveLength(0);
  });
  it("quem não pode ler a tabela (recepção sem Cérebro, gente de fora) não vê nada, nem se houver sessão", async () => {
    const s = await svc();
    const m = montar({ sessao: true });
    for (const quem of [RECEPCAO, OUTRO]) expect(await s.getView(m.ctx(quem)), quem).toMatchObject({ available: false, reason: "Você não tem acesso ao Cérebro da IA desta empresa." });
  });
});

describe("iniciar", () => {
  it("só o dono inicia; gerente e equipe Naya não; iniciar duas vezes não cria duas sessões", async () => {
    const s = await svc(); const m = montar();
    expect(await s.getView(m.ctx(DONO))).toMatchObject({ available: true, session: null, canStart: true });
    expect(await s.getView(m.ctx(GERENTE))).toMatchObject({ session: null, canStart: false });
    expect(await s.getView(m.ctx(EQUIPE))).toMatchObject({ session: null, canStart: false });
    for (const quem of [GERENTE, EQUIPE, RECEPCAO]) expect(await s.start(m.ctx(quem)), quem).toMatchObject({ ok: false });
    expect(m.tables.onboarding_sessions).toHaveLength(0);
    expect(await s.start(m.ctx(DONO))).toEqual({ ok: true });
    expect(await s.start(m.ctx(DONO))).toEqual({ ok: true });
    expect(m.tables.onboarding_sessions).toHaveLength(1);
    expect(m.sessao().created_by).toBe(DONO);
  });
});

describe("aviso de privacidade antes do preenchimento", () => {
  it("nenhuma resposta é aceita antes de ler o aviso; depois de ler, fica registrado quem, quando e a versão", async () => {
    const s = await svc(); const m = montar(); await s.start(m.ctx(DONO));
    expect(await s.answer(m.ctx(DONO), { kind: "triage", id: "S1", value: "funcionando" })).toEqual({ ok: false, error: "Leia o aviso de privacidade antes de começar." });
    let v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session && v.session.privacy.needsAck).toBe(true);
    expect(await s.acknowledge(m.ctx(DONO))).toEqual({ ok: true });
    expect(m.sessao()).toMatchObject({ privacy_notice_version: s.PRIVACY_NOTICE_VERSION, privacy_notice_ack_by: DONO, privacy_notice_ack_at: NOW.toISOString() });
    v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session && v.session.privacy.needsAck).toBe(false);
    expect((await s.answer(m.ctx(DONO), { kind: "triage", id: "S1", value: "funcionando" })).ok).toBe(true);
  });
  it("quando a versão do aviso muda, a tela volta a pedir a leitura", async () => {
    const s = await svc(); const { m } = await pronta();
    m.sessao().privacy_notice_version = "versao-antiga";
    const v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session && v.session.privacy.needsAck).toBe(true);
  });
});

describe("a entrevista", () => {
  it("começa pela triagem, depois pergunta por lacunas; guarda quem respondeu e devolve alertas e a próxima etapa", async () => {
    const s = await svc(); const { m } = await pronta();
    let v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session && v.session.step).toMatchObject({ kind: "triage", triage: { id: "S1" } });
    await triagemToda(m, s);
    v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session && v.session.step).toMatchObject({ kind: "question" });
    const r = await s.answer(m.ctx(DONO), { kind: "question", id: "A02", text: "Academia de bairro. Dono: CPF 529.982.247-25" });
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.alerts.map((a) => a.kind)).toContain("cpf");
    expect((m.sessao().answers as { answers: Record<string, Row> }).answers.A02).toMatchObject({ by: DONO, by_kind: "empresa" });
  });
  it("não pergunta o que já está no Cérebro", async () => {
    const s = await svc();
    const { m } = await pronta({ brain: [{ client_id: CLIENTE, key: "nome_comercial", layer: "identity", answer: "Academia Exemplo", approved: true }] });
    await triagemToda(m, s);
    const v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session && v.session.step).toMatchObject({ kind: "question" });
    expect(v.available && v.session && v.session.step && v.session.step.kind === "question" && v.session.step.question.id).not.toBe("A01");
  });
  it("essencial não pode ser \"não se aplica\"; FAQ não repete; resposta curta é recusada", async () => {
    const s = await svc(); const { m } = await pronta(); await triagemToda(m, s);
    expect(await s.answer(m.ctx(DONO), { kind: "na", id: "A01" })).toMatchObject({ ok: false });
    expect((await s.answer(m.ctx(DONO), { kind: "na", id: "P08" })).ok).toBe(true);
    expect((await s.answer(m.ctx(DONO), { kind: "faq", question: "Tem estacionamento?", answer: "Sim, gratuito." })).ok).toBe(true);
    expect(await s.answer(m.ctx(DONO), { kind: "faq", question: "tem estacionamento", answer: "Outra" })).toMatchObject({ ok: false });
    expect(await s.answer(m.ctx(DONO), { kind: "question", id: "A02", text: "ok" })).toMatchObject({ ok: false });
    expect(await s.answer(m.ctx(DONO), { kind: "xyz" } as never)).toMatchObject({ ok: false });
  });
  it("gerente e equipe Naya só respondem com autorização do dono; sem ela, nem a tela de preenchimento", async () => {
    const s = await svc(); const { m } = await pronta();
    for (const quem of [GERENTE, EQUIPE]) {
      expect(await s.answer(m.ctx(quem), { kind: "triage", id: "S1", value: "funcionando" }), quem).toMatchObject({ ok: false });
      const v = await s.getView(m.ctx(quem));
      expect(v.available && v.session && v.session.role).toMatchObject({ isOwner: false, canFill: false, canConfirm: false, canApply: false });
      expect(v.available && v.session && v.session.grants).toBeNull(); // só o dono vê quem foi autorizado
    }
    const g = await s.grant(m.ctx(DONO), { granteeUserId: GERENTE, granteeKind: "gerente", scopes: ["preencher"] });
    expect(g.ok).toBe(true);
    expect((await s.answer(m.ctx(GERENTE), { kind: "triage", id: "S1", value: "funcionando" })).ok).toBe(true);
    expect((m.sessao().answers as { triage: Record<string, Row> }).triage.S1).toMatchObject({ by: GERENTE, by_kind: "empresa" });
    expect(await s.answer(m.ctx(EQUIPE), { kind: "triage", id: "S2", value: "nao" })).toMatchObject({ ok: false }); // a autorização é nominal
  });
  it("só o dono concede e revoga; revogada, a pessoa deixa de poder na hora", async () => {
    const s = await svc(); const { m } = await pronta();
    expect(await s.grant(m.ctx(GERENTE), { granteeUserId: GERENTE, granteeKind: "gerente", scopes: ["preencher"] })).toMatchObject({ ok: false });
    const g = await s.grant(m.ctx(DONO), { granteeUserId: EQUIPE, granteeKind: "equipe_naya", scopes: ["preencher"] });
    if (!g.ok) throw new Error(g.error);
    expect((await s.answer(m.ctx(EQUIPE), { kind: "triage", id: "S1", value: "funcionando" })).ok).toBe(true);
    expect((m.sessao().answers as { triage: Record<string, Row> }).triage.S1).toMatchObject({ by_kind: "equipe_naya", grant_id: g.grant.id });
    const v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session && v.session.grants).toHaveLength(1);
    expect(await s.revoke(m.ctx(EQUIPE), g.grant.id)).toMatchObject({ ok: false });
    expect(await s.revoke(m.ctx(DONO), g.grant.id)).toEqual({ ok: true });
    expect(await s.answer(m.ctx(EQUIPE), { kind: "triage", id: "S2", value: "nao" })).toMatchObject({ ok: false });
  });
});

describe("F58: perfil sem a permissão (recepção, só conversas) e gente de fora", () => {
  it("não lê o aviso, não responde, não autoriza nem revoga, não gera, não decide e não aplica; a sessão fica intacta", async () => {
    const s = await svc(); const { m } = await pronta();
    const g = await s.grant(m.ctx(DONO), { granteeUserId: GERENTE, granteeKind: "gerente", scopes: ["preencher"] });
    if (!g.ok) throw new Error(g.error);
    const antes = JSON.stringify(m.sessao());
    const semIA = { chat: (async () => ({ ok: true, text: "{}" })) as never, runtime: async () => ({ chain: [], underBudget: true }) };
    for (const quem of [RECEPCAO, OUTRO]) {
      expect(await s.acknowledge(m.ctx(quem)), `${quem}: aviso`).toMatchObject({ ok: false });
      expect(await s.answer(m.ctx(quem), { kind: "triage", id: "S1", value: "funcionando" }), `${quem}: responder`).toMatchObject({ ok: false });
      expect(await s.answer(m.ctx(quem), { kind: "faq", question: "Tem estacionamento?", answer: "Sim, gratuito para alunos." }), `${quem}: FAQ`).toMatchObject({ ok: false });
      expect(await s.grant(m.ctx(quem), { granteeUserId: quem, granteeKind: "gerente", scopes: ["preencher", "aplicar"] }), `${quem}: autorizar`).toMatchObject({ ok: false });
      expect(await s.grantByEmail(m.ctx(quem), { email: "gerente@exemplo.com", kind: "gerente", scopes: ["preencher"] }, { staffUserIdByEmail: async () => null }), `${quem}: autorizar por e-mail`).toMatchObject({ ok: false });
      expect(await s.revoke(m.ctx(quem), g.grant.id), `${quem}: revogar`).toMatchObject({ ok: false });
      expect(await s.generate(m.ctx(quem), semIA), `${quem}: gerar`).toMatchObject({ ok: false });
      expect(await s.decide(m.ctx(quem), "1", { action: "aprovar" } as never), `${quem}: decidir`).toMatchObject({ ok: false });
      expect(await s.decideBulk(m.ctx(quem), { action: "aprovar", ids: ["1"], allEligible: true }), `${quem}: decidir em lote`).toMatchObject({ ok: false });
      expect(await s.applyAll(m.ctx(quem)), `${quem}: aplicar`).toMatchObject({ ok: false });
    }
    expect(JSON.stringify(m.sessao())).toBe(antes);
    expect(m.tables.brain_items).toHaveLength(0);
  });
});

describe("proposta, revisão e aplicação, ponta a ponta", () => {
  const ia = (texto: string, caro = 1500): Deps["chat"] => async () => ({ ok: true, text: texto, provider: "openai", model: "m", costMicros: caro, ms: 3, failed: [] } as never);
  const semIA = { chat: ia("{}"), runtime: async () => ({ chain: [], underBudget: true }) };

  it("sem nada respondido não gera proposta", async () => {
    const s = await svc(); const { m } = await pronta();
    expect(await s.generate(m.ctx(DONO), semIA)).toEqual({ ok: false, error: "Responda ao menos uma pergunta antes de gerar a proposta." });
  });
  it("fluxo completo sem IA: responde, gera, revisa (com confirmação do dono), aplica; o Cérebro é escrito pelo usuário e a sessão fecha com o registro", async () => {
    const s = await svc(); const { m } = await pronta(); await triagemToda(m, s);
    await s.answer(m.ctx(DONO), { kind: "question", id: "A02", text: "Academia de bairro desde 2010" });
    await s.answer(m.ctx(DONO), { kind: "question", id: "P06", text: "Pix e cartão" });
    const g = await s.generate(m.ctx(DONO), semIA);
    expect(g).toEqual({ ok: true, level: "basico", items: 2 });
    expect(m.sessao().status).toBe("proposto");
    let v = await s.getView(m.ctx(DONO));
    if (!v.available || !v.session?.proposal) throw new Error("sem proposta");
    expect(v.session.proposal.summary).toMatchObject({ total: 2, decided: 0, canApply: false });
    expect(v.session.proposal.items.every((i) => i.verdict.state === "bloqueado")).toBe(true); // nada decidido: nada aplicado
    expect(await s.applyAll(m.ctx(DONO))).toMatchObject({ ok: false });

    expect((await s.decide(m.ctx(DONO), "A02", { action: "aprovar" })).ok).toBe(true);
    expect((await s.decide(m.ctx(DONO), "P06", { action: "aprovar" })).ok).toBe(true); // reforçada, mas ainda sem confirmar
    expect(m.sessao().status).toBe("revisado");
    expect(await s.applyAll(m.ctx(DONO))).toMatchObject({ ok: false }); // P06 bloqueada: falta a confirmação
    expect(m.tables.brain_items).toHaveLength(0);

    expect((await s.decide(m.ctx(DONO), "P06", { action: "aprovar", confirm: true })).ok).toBe(true);
    const r = await s.applyAll(m.ctx(DONO));
    expect(r.ok && r.results.map((x) => x.action)).toEqual(["criado", "criado"]);
    expect(m.tables.brain_items.map((b) => b.key)).toEqual(["sobre", "pagamento"]);
    expect(m.log.filter((l) => l.table === "brain_items").every((l) => l.client === "user")).toBe(true);
    expect(m.sessao().status).toBe("aplicado");
    v = await s.getView(m.ctx(DONO)); // sessão encerrada: a próxima visão volta ao estado "sem sessão"
    expect(v).toMatchObject({ available: true, session: null, canStart: true });
  });
  it("com IA: usa a IA da empresa, registra provedor e custo, e a proposta fica como nível ia", async () => {
    const s = await svc(); const { m } = await pronta(); await triagemToda(m, s);
    await s.answer(m.ctx(DONO), { kind: "question", id: "R01", text: "cancelamento com 30 dias de aviso por escrito" });
    const texto = JSON.stringify({ items: [{ id: "R01", text: "Cancelamento com 30 dias de aviso, por escrito." }] });
    const r = await s.generate(m.ctx(DONO), { chat: ia(texto, 1500), runtime: async () => ({ chain: [{ provider: "openai", model: "m" }], underBudget: true }) });
    expect(r).toEqual({ ok: true, level: "ia", items: 1 });
    expect(m.sessao()).toMatchObject({ ai_provider: "openai", cost_micros: 1500 });
    const v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session?.proposal?.items[0]).toMatchObject({ organized_by_ai: true, original: "cancelamento com 30 dias de aviso por escrito" });
  });
  it("gerente autorizado a aplicar e a confirmar aplica com a autorização registrada; sem esses escopos, não", async () => {
    const s = await svc(); const { m } = await pronta(); await triagemToda(m, s);
    await s.answer(m.ctx(DONO), { kind: "question", id: "A02", text: "Academia de bairro desde 2010" });
    await s.generate(m.ctx(DONO), semIA);
    await s.decide(m.ctx(DONO), "A02", { action: "aprovar" });
    expect(await s.applyAll(m.ctx(GERENTE))).toMatchObject({ ok: false });
    (m.sessao().authorizations as unknown[]).push(grant(GERENTE, "gerente", ["aplicar"]));
    const r = await s.applyAll(m.ctx(GERENTE));
    expect(r.ok).toBe(true);
    expect(m.sessao().applied).toMatchObject({ applied_by: GERENTE, applied_by_kind: "empresa", grant_id: "g-gerente" });
    expect(m.tables.brain_items[0].updated_by).toBe(GERENTE);
  });
  it("valor fora do catálogo da própria empresa bloqueia; o catálogo de outra empresa não conta", async () => {
    const s = await svc();
    const { m } = await pronta({ offerings: [{ client_id: CLIENTE, active: true, name: "Mensal", price: "99.90", promo_price: null }, { client_id: "outra", active: true, name: "X", price: "109.90", promo_price: null }] });
    await triagemToda(m, s);
    await s.answer(m.ctx(DONO), { kind: "question", id: "P06", text: "Mensal R$ 109,90 no Pix" });
    await s.generate(m.ctx(DONO), semIA);
    await s.decide(m.ctx(DONO), "P06", { action: "aprovar", confirm: true });
    const v = await s.getView(m.ctx(DONO));
    expect(v.available && v.session?.proposal?.items[0].verdict).toMatchObject({ state: "bloqueado", conflict: ["109,90"] });
    expect(await s.applyAll(m.ctx(DONO))).toMatchObject({ ok: false });
    expect((await s.decide(m.ctx(DONO), "P06", { action: "aprovar", confirm: true, ackCatalog: true })).ok).toBe(true);
    expect((await s.applyAll(m.ctx(DONO))).ok).toBe(true);
  });
  it("alterar respostas depois de gerar a proposta descarta a proposta e a revisão", async () => {
    const s = await svc(); const { m } = await pronta(); await triagemToda(m, s);
    await s.answer(m.ctx(DONO), { kind: "question", id: "A02", text: "Academia de bairro desde 2010" });
    await s.generate(m.ctx(DONO), semIA);
    await s.decide(m.ctx(DONO), "A02", { action: "aprovar" });
    await s.answer(m.ctx(DONO), { kind: "question", id: "A02", text: "Academia de bairro desde 2012" });
    expect(m.sessao()).toMatchObject({ status: "respondido", proposal: null });
    expect(await s.applyAll(m.ctx(DONO))).toMatchObject({ ok: false });
    expect(m.tables.brain_items).toHaveLength(0);
  });
});

describe("autorizar pelo e-mail e mostrar quem foi autorizado", () => {
  const staffPorEmail = async (email: string) => (email === "ana@naya.com" ? EQUIPE : null);
  it("gerente é achado entre os usuários da empresa; e-mail desconhecido ou de outra pessoa é recusado", async () => {
    const s = await svc(); const { m } = await pronta();
    expect(await s.grantByEmail(m.ctx(DONO), { email: " Gerente@Exemplo.com ", kind: "gerente", scopes: ["preencher"] }, { staffUserIdByEmail: staffPorEmail })).toMatchObject({ ok: true });
    expect(await s.grantByEmail(m.ctx(DONO), { email: "ninguem@exemplo.com", kind: "gerente", scopes: ["preencher"] }, { staffUserIdByEmail: staffPorEmail })).toEqual({ ok: false, error: "Não encontramos essa pessoa entre os usuários da empresa." });
    expect(await s.grantByEmail(m.ctx(DONO), { email: "recepcao@exemplo.com", kind: "gerente", scopes: ["preencher"] }, { staffUserIdByEmail: staffPorEmail })).toMatchObject({ ok: false }); // sem a permissão do Cérebro
    expect(await s.grantByEmail(m.ctx(DONO), { email: "isto não é e-mail", kind: "gerente", scopes: ["preencher"] }, { staffUserIdByEmail: staffPorEmail })).toEqual({ ok: false, error: "Digite um e-mail válido." });
  });
  it("equipe Naya: só quem de fato é da equipe; a recusa é igual para \"não existe\" e \"não é da equipe\" (não dá para sondar quem é equipe)", async () => {
    const s = await svc(); const { m } = await pronta();
    const naoExiste = await s.grantByEmail(m.ctx(DONO), { email: "ninguem@x.com", kind: "equipe_naya", scopes: ["preencher"] }, { staffUserIdByEmail: staffPorEmail });
    m.tables.naya_staff.length = 0; // a pessoa existe, mas deixou de ser da equipe
    const naoEquipe = await s.grantByEmail(m.ctx(DONO), { email: "ana@naya.com", kind: "equipe_naya", scopes: ["preencher"] }, { staffUserIdByEmail: async (e) => (e === "ana@naya.com" ? EQUIPE : null) });
    expect(naoExiste).toEqual(naoEquipe);
    expect(naoExiste).toEqual({ ok: false, error: "Não encontramos essa pessoa na equipe Naya." });
  });
  it("só o dono autoriza por e-mail; validade de 1 a 30 dias; a autorização usa a validade pedida", async () => {
    const s = await svc(); const { m } = await pronta(); const deps = { staffUserIdByEmail: staffPorEmail };
    expect(await s.grantByEmail(m.ctx(GERENTE), { email: "gerente@exemplo.com", kind: "gerente", scopes: ["preencher"] }, deps)).toMatchObject({ ok: false });
    for (const days of [0, 31, 1.5, -2]) expect(await s.grantByEmail(m.ctx(DONO), { email: "gerente@exemplo.com", kind: "gerente", scopes: ["preencher"], days }, deps), String(days)).toMatchObject({ ok: false });
    const r = await s.grantByEmail(m.ctx(DONO), { email: "gerente@exemplo.com", kind: "gerente", scopes: ["preencher"], days: 3 }, deps);
    expect(r.ok && Date.parse(r.grant.expires_at) - NOW.getTime()).toBe(3 * 86400000);
  });
  it("o dono vê o nome de quem autorizou (gerente pelo nome, equipe como \"Equipe Naya\", sem e-mail nem id), do mais novo para o mais antigo", async () => {
    const s = await svc(); const { m } = await pronta(); const deps = { staffUserIdByEmail: staffPorEmail };
    await s.grantByEmail(m.ctx(DONO), { email: "gerente@exemplo.com", kind: "gerente", scopes: ["preencher"] }, deps);
    await s.grantByEmail(m.ctx(DONO), { email: "ana@naya.com", kind: "equipe_naya", scopes: ["aplicar"] }, deps);
    const v = await s.getView(m.ctx(DONO));
    const g = v.available && v.session ? v.session.grants : null;
    expect(g?.map((x) => x.label)).toEqual(["Equipe Naya", "Gerente Beto"]);
  });
  it("sem sessão aberta, mostra quando foi aplicado o último onboarding", async () => {
    const s = await svc(); const m = montar();
    m.tables.onboarding_sessions.push({ id: "antiga", client_id: CLIENTE, template_key: "academia", status: "aplicado", applied: { applied_by_kind: "equipe_naya" }, applied_at: "2026-10-20T10:00:00.000Z", answers: {}, authorizations: [] });
    expect(await s.getView(m.ctx(DONO))).toMatchObject({ available: true, session: null, canStart: true, lastApplied: { at: "2026-10-20T10:00:00.000Z", by_kind: "equipe_naya" } });
    expect(await s.getView(montar().ctx(DONO))).toMatchObject({ lastApplied: null });
  });
});
