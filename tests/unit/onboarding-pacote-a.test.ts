// Onboarding Inteligente, Pacote A (ajustes pedidos pelo dono após a fumaça): entrevista por páginas (voltar, editar, obrigatórias que travam), salvar sem apagar nem sobrescrever em silêncio,
// e revisão em lote que nunca confirma item reforçado. Parte pura (motor) e parte com o serviço sobre o banco falso.
import { describe, expect, it, vi } from "vitest";
import { ACADEMIA } from "@/lib/brain-templates";
import { emptyState, markNotApplicable, pageMissing, pagesOf, reachable, saveBatch, setAnswer, setTriage, textHash, type Existing, type State } from "@/lib/onboarding-engine";
import type { Ctx } from "@/lib/onboarding-service";
import { fakeTables } from "../support/fake-db";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const T = ACADEMIA;
const NOW = new Date("2026-10-25T12:00:00.000Z");
const WHO = { by: "u-dono", by_kind: "empresa" as const };
const vazio: Existing = { answers: {}, faqs: [] };
const ok = <X,>(r: { ok: true; state: State; value: X } | { ok: false; error: string }) => { if (!r.ok) throw new Error(r.error); return r; };
const triagemToda = (s: State, over: Record<string, string> = {}) => Object.entries({ S1: "funcionando", S2: "sim", S3: "sim", S4: "sim", S5: "sim", ...over }).reduce((acc, [id, v]) => ok(setTriage(T, acc, id, v, WHO, NOW)).state, s);
const responde = (s: State, id: string, text = "texto de resposta") => ok(setAnswer(T, s, id, text, WHO, NOW)).state;
const page = (s: State, key: string) => pagesOf(T, s).find((p) => p.key === key)!;

describe("páginas da entrevista", () => {
  it("começa na triagem, termina em gerar, e só traz páginas com pergunta (a triagem dispensa as que não se aplicam)", () => {
    const todas = pagesOf(T, triagemToda(emptyState()));
    expect(todas[0].key).toBe("triagem");
    expect(todas.at(-1)?.key).toBe("gerar");
    expect(todas.map((p) => p.key)).toEqual(["triagem", ...T.sections.map((x) => x.key), "gerar"]);
    const sem = pagesOf(T, triagemToda(emptyState(), { S2: "nao", S3: "nao", S4: "nao", S5: "nao" }));
    const ids = sem.flatMap((p) => p.ids);
    for (const id of ["A09", "M02", "P04", "R04"]) expect(ids).not.toContain(id);
  });
  it("a pergunta de horário entre unidades (H03) não existe mais; o WhatsApp das outras unidades está em A09", () => {
    const ids = pagesOf(T, triagemToda(emptyState())).flatMap((p) => p.ids);
    expect(ids).not.toContain("H03");
    expect(ids).toContain("A09");
  });
  it("só as essenciais travam; a triagem trava até ser toda respondida", () => {
    let s = emptyState();
    expect(pageMissing(T, s, vazio, page(s, "triagem"))).toEqual(["S1", "S2", "S3", "S4", "S5"]);
    s = triagemToda(s);
    expect(pageMissing(T, s, vazio, page(s, "triagem"))).toEqual([]);
    const m = pageMissing(T, s, vazio, page(s, "a_academia"));
    expect(m).toEqual(["A01", "A02", "A03", "A04", "A07"]); // todas as essenciais da página e nenhuma opcional ou condicional
    s = responde(s, "A01");
    expect(pageMissing(T, s, vazio, page(s, "a_academia"))).not.toContain("A01");
  });
  it("uma pergunta que já está no Cérebro conta como respondida", () => {
    const s = triagemToda(emptyState());
    expect(pageMissing(T, s, { answers: { nome_comercial: "Academia X", sobre: "Bairro", situacao: "Aberta", endereco: "Rua A", contatos: "Zap" }, faqs: [] }, page(s, "a_academia"))).toEqual([]);
  });
  it("não deixa avançar além da primeira página com obrigatória pendente; voltar é sempre livre", () => {
    let s = emptyState();
    expect(reachable(T, s, vazio).limit).toBe(0);
    s = triagemToda(s);
    const r = reachable(T, s, vazio);
    expect(r.pages[r.limit].key).toBe("a_academia");
    for (const id of ["A01", "A02", "A03", "A04", "A07"]) s = responde(s, id);
    expect(reachable(T, s, vazio).pages[reachable(T, s, vazio).limit].key).toBe("planos_matricula");
  });
  it("com todas as essenciais respondidas, a página de gerar é alcançável", () => {
    let s = triagemToda(emptyState());
    for (const p of pagesOf(T, s)) for (const id of pageMissing(T, s, vazio, p)) s = responde(s, id);
    const r = reachable(T, s, vazio);
    expect(r.pages[r.limit].key).toBe("gerar");
  });
});

describe("salvar um bloco sem apagar nem sobrescrever em silêncio", () => {
  const s0 = triagemToda(responde(emptyState(), "A02", "Academia de bairro"));
  const allowed = new Set(["A01", "A02", "A05", "A06"]);
  it("grava várias respostas de uma vez, com autor e data", () => {
    const r = saveBatch(T, s0, allowed, { answers: { A01: { text: "Academia Exemplo", base: textHash("") }, A05: { text: "Piscina e sala de lutas", base: textHash("") } } }, WHO, NOW);
    expect(r.saved).toEqual(["A01", "A05"]);
    expect(r.state.answers.A01).toMatchObject({ text: "Academia Exemplo", by: "u-dono", by_kind: "empresa" });
  });
  it("campo em branco NÃO apaga a resposta que já existe", () => {
    const r = saveBatch(T, s0, allowed, { answers: { A02: { text: "   ", base: textHash("Academia de bairro") } } }, WHO, NOW);
    expect(r.state.answers.A02.text).toBe("Academia de bairro");
    expect(r.unchanged).toEqual(["A02"]);
  });
  it("texto igual não regrava (continua com o autor e a data originais)", () => {
    const r = saveBatch(T, s0, allowed, { answers: { A02: { text: "Academia de bairro", base: textHash("Academia de bairro") } } }, WHO, new Date("2027-01-01T00:00:00Z"));
    expect(r.state).toBe(s0);
    expect(r.saved).toEqual([]);
  });
  it("editar uma resposta que a página viu muda só ela; o resto fica", () => {
    const r = saveBatch(T, s0, allowed, { answers: { A02: { text: "Academia de bairro, desde 2010", base: textHash("Academia de bairro") } } }, WHO, NOW);
    expect(r.saved).toEqual(["A02"]);
    expect(r.state.answers.A02.text).toBe("Academia de bairro, desde 2010");
    expect(r.state.triage).toEqual(s0.triage);
  });
  it("se a resposta mudou depois que a página foi aberta, NÃO sobrescreve e avisa o conflito", () => {
    const r = saveBatch(T, s0, allowed, { answers: { A02: { text: "Minha versão", base: textHash("versão antiga que a página abriu") } } }, WHO, NOW);
    expect(r.conflicts).toEqual(["A02"]);
    expect(r.state.answers.A02.text).toBe("Academia de bairro");
  });
  it("sem o resumo da página (base), não sobrescreve uma resposta existente", () => {
    const r = saveBatch(T, s0, allowed, { answers: { A02: { text: "Outra coisa" } } }, WHO, NOW);
    expect(r.conflicts).toEqual(["A02"]);
    expect(r.state.answers.A02.text).toBe("Academia de bairro");
  });
  it("resposta curta demais é recusada e não grava", () => {
    const r = saveBatch(T, s0, allowed, { answers: { A01: { text: "ok", base: textHash("") } } }, WHO, NOW);
    expect(r.tooShort).toEqual(["A01"]);
    expect(r.state.answers.A01).toBeUndefined();
  });
  it("só mexe nas perguntas da página aberta", () => {
    const r = saveBatch(T, s0, allowed, { answers: { P01: { text: "Plano mensal", base: textHash("") } }, triage: { S1: "preparacao" } }, WHO, NOW);
    expect(r.refused.sort()).toEqual(["P01", "S1"]);
    expect(r.state.answers.P01).toBeUndefined();
    expect(r.state.triage.S1.value).toBe("funcionando");
  });
  it("não se aplica: vale para opcional sem resposta; nunca para essencial nem por cima de texto escrito", () => {
    const r = saveBatch(T, s0, allowed, { na: ["A05", "A01", "A02"] }, WHO, NOW);
    expect(r.saved).toEqual(["A05"]);
    expect(r.refused.sort()).toEqual(["A01", "A02"]);
    expect(r.state.answers.A02.text).toBe("Academia de bairro");
    expect(r.state.answers.A05.na).toBe(true);
  });
  it("trocar a resposta de triagem grava só o que mudou; manter igual não regrava", () => {
    const a = saveBatch(T, s0, new Set(["S1", "S2"]), { triage: { S1: "funcionando", S2: "nao" } }, WHO, NOW);
    expect(a.saved).toEqual(["S2"]);
    expect(a.unchanged).toEqual(["S1"]);
  });
  it("devolve os alertas de dado pessoal da resposta salva (CPF)", () => {
    const r = saveBatch(T, s0, allowed, { answers: { A01: { text: "Responsável 529.982.247-25", base: textHash("") } } }, WHO, NOW);
    expect(r.alerts.A01?.[0].kind).toBe("cpf");
  });
  it("não se aplica por cima de um 'não se aplica' antigo mantém; escrever depois dele troca por texto", () => {
    const comNa = ok(markNotApplicable(T, s0, "A05", WHO, NOW)).state;
    expect(saveBatch(T, comNa, allowed, { na: ["A05"] }, WHO, NOW).unchanged).toEqual(["A05"]);
    const r = saveBatch(T, comNa, allowed, { answers: { A05: { text: "Agora tem piscina", base: textHash("") } } }, WHO, NOW);
    expect(r.state.answers.A05.text).toBe("Agora tem piscina");
  });
});

// ---------- serviço ----------
const CLIENTE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DONO = "11111111-1111-4111-8111-111111111111";
const GERENTE = "22222222-2222-4222-8222-222222222222";
const RECEPCAO = "44444444-4444-4444-8444-444444444444";
const svc = () => import("@/lib/onboarding-service");
function montar() {
  const f = fakeTables({
    roles: [{ id: "r-dono", client_id: CLIENTE, is_owner: true, perms: [] }, { id: "r-ger", client_id: CLIENTE, is_owner: false, perms: ["cerebro"] }, { id: "r-rec", client_id: CLIENTE, is_owner: false, perms: ["conversas"] }],
    members: [{ client_id: CLIENTE, user_id: DONO, role_id: "r-dono", email: "dono@exemplo.com", name: "Dona Ana" }, { client_id: CLIENTE, user_id: GERENTE, role_id: "r-ger", email: "gerente@exemplo.com", name: "Gerente Beto" }, { client_id: CLIENTE, user_id: RECEPCAO, role_id: "r-rec", email: "recepcao@exemplo.com" }],
    naya_staff: [], brain_items: [], offerings: [], onboarding_sessions: [],
  }, { defaults: { onboarding_sessions: { status: "rascunho", answers: {}, authorizations: [], privacy_notice_version: null, privacy_notice_ack_by: null, privacy_notice_ack_at: null, proposal: null, applied: null, cost_micros: 0, ai_provider: null }, brain_items: { approved: true } } });
  const admin = f.client("admin") as never, user = f.client("user") as never;
  const ctx = (userId: string): Ctx => ({ admin, user, userId, client: { id: CLIENTE, slug: "academia-exemplo", name: "Academia Exemplo", segment: "academia" }, now: NOW });
  return { ...f, ctx, sessao: () => f.tables.onboarding_sessions[0] };
}
async function pronta() {
  const m = montar(), s = await svc();
  await s.start(m.ctx(DONO)); await s.acknowledge(m.ctx(DONO));
  return { m, s };
}
const triagem = { S1: "funcionando", S2: "sim", S3: "sim", S4: "sim", S5: "sim" };
const baseDe = async (m: ReturnType<typeof montar>, s: Awaited<ReturnType<typeof svc>>, id: string, pagina: string) => {
  const v = await s.getView(m.ctx(DONO)); if (!v.available || !v.session) throw new Error("sem sessão");
  const p = (await s.getView(m.ctx(DONO), { page: pagina }) as never as { session: { page: { questions?: { id: string; base: string }[] } } }).session.page;
  return p.questions?.find((q) => q.id === id)?.base ?? "";
};
const semIA = { chat: (async () => ({ ok: true, text: "{}", provider: "x", model: "m", costMicros: 0, ms: 1, failed: [] })) as never, runtime: async () => ({ chain: [], underBudget: true }) };

describe("serviço: salvar o bloco da página", () => {
  it("triagem e perguntas em uma chamada; 'continuar' só avança quando não falta obrigatória", async () => {
    const { m, s } = await pronta();
    const t = await s.saveBlock(m.ctx(DONO), { page: "triagem", go: "continuar", triage: triagem });
    expect(t).toMatchObject({ ok: true, saved: 5, missing: [], next: "a_academia" });
    const r = await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "continuar", answers: { A01: { text: "Academia Exemplo", base: textHash("") }, A02: { text: "Academia de bairro", base: textHash("") } } });
    if (!r.ok) throw new Error(r.error);
    expect(r.saved).toBe(2);
    expect(r.next).toBe("a_academia"); // faltam A03, A04 e A07
    expect(r.missing.map((x) => x.id)).toEqual(["A03", "A04", "A07"]);
    expect(m.sessao().answers).toMatchObject({ answers: { A01: { text: "Academia Exemplo", by: DONO }, A02: { by: DONO } } });
    const ok2 = await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "continuar", answers: { A03: { text: "Aberta", base: textHash("") }, A04: { text: "Rua A, 10", base: textHash("") }, A07: { text: "WhatsApp comercial", base: textHash("") } } });
    expect(ok2).toMatchObject({ ok: true, missing: [], next: "planos_matricula" });
  });
  it("'salvar' grava e fica na página, mesmo com obrigatória pendente", async () => {
    const { m, s } = await pronta();
    await s.saveBlock(m.ctx(DONO), { page: "triagem", go: "salvar", triage: triagem });
    const r = await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A01: { text: "Academia Exemplo", base: textHash("") } } });
    expect(r).toMatchObject({ ok: true, saved: 1, next: "a_academia" });
  });
  it("resposta que mudou desde que a página abriu não é sobrescrita (conflito); em branco não apaga", async () => {
    const { m, s } = await pronta();
    await s.saveBlock(m.ctx(DONO), { page: "triagem", go: "salvar", triage: triagem });
    await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A02: { text: "Versão da aba 1", base: textHash("") } } });
    const velha = textHash("");
    const r = await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A02: { text: "Versão da aba 2", base: velha }, A01: { text: "  ", base: velha } } });
    expect(r).toMatchObject({ ok: true, saved: 0, conflicts: [{ id: "A02" }] });
    expect((m.sessao().answers as { answers: Record<string, { text: string }> }).answers.A02.text).toBe("Versão da aba 1");
    const atual = await baseDe(m, s, "A02", "a_academia");
    expect(atual).toBe(textHash("Versão da aba 1"));
    expect(await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A02: { text: "Versão final", base: atual } } })).toMatchObject({ ok: true, saved: 1 });
  });
  it("com proposta pronta, mudar resposta exige a confirmação de descartar; sem ela nada muda", async () => {
    const { m, s } = await pronta();
    await s.saveBlock(m.ctx(DONO), { page: "triagem", go: "salvar", triage: triagem });
    await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A02: { text: "Academia de bairro", base: textHash("") } } });
    await s.generate(m.ctx(DONO), semIA);
    expect(m.sessao().status).toBe("proposto");
    const base = textHash("Academia de bairro");
    const recusa = await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A02: { text: "Academia de bairro, desde 2010", base } } });
    expect(recusa).toMatchObject({ ok: false });
    expect(m.sessao()).toMatchObject({ status: "proposto" });
    expect((m.sessao().answers as { answers: Record<string, { text: string }> }).answers.A02.text).toBe("Academia de bairro");
    const sem = await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A02: { text: "Academia de bairro", base } } }); // nada mudou: não descarta
    expect(sem).toMatchObject({ ok: true, saved: 0, discardedProposal: false });
    expect(m.sessao().status).toBe("proposto");
    const com = await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", discardProposal: true, answers: { A02: { text: "Academia de bairro, desde 2010", base } } });
    expect(com).toMatchObject({ ok: true, saved: 1, discardedProposal: true });
    expect(m.sessao()).toMatchObject({ status: "respondido", proposal: null });
    expect(m.tables.brain_items).toHaveLength(0);
  });
  it("sem autorização ninguém salva: recepção e gerente sem a autorização do dono são recusados e nada é gravado", async () => {
    const { m, s } = await pronta();
    for (const quem of [RECEPCAO, GERENTE]) expect(await s.saveBlock(m.ctx(quem), { page: "triagem", go: "salvar", triage: triagem }), quem).toMatchObject({ ok: false });
    expect(m.sessao().answers).toEqual({});
  });
  it("página desconhecida ou a de gerar não recebem respostas", async () => {
    const { m, s } = await pronta();
    expect(await s.saveBlock(m.ctx(DONO), { page: "nao_existe", go: "salvar" })).toMatchObject({ ok: false });
    expect(await s.saveBlock(m.ctx(DONO), { page: "gerar", go: "salvar" })).toMatchObject({ ok: false });
  });
  it("a visão traz o total real, as etapas com o que falta e trava o avanço (clamped)", async () => {
    const { m, s } = await pronta();
    await s.saveBlock(m.ctx(DONO), { page: "triagem", go: "salvar", triage: triagem });
    const v = await s.getView(m.ctx(DONO), { page: "gerar" });
    if (!v.available || !v.session) throw new Error("sem sessão");
    expect(v.session.page).toMatchObject({ key: "a_academia", clamped: true });
    expect(v.session.progress.total).toBe(41);
    const nav = v.session.pages;
    expect(nav.find((n) => n.key === "a_academia")).toMatchObject({ open: true, current: true, missing: 5 });
    expect(nav.find((n) => n.key === "planos_matricula")?.open).toBe(false);
    const volta = await s.getView(m.ctx(DONO), { page: "triagem" });
    expect(volta.available && volta.session?.page.key).toBe("triagem");
  });
});

describe("serviço: revisão em lote", () => {
  async function comProposta() {
    const { m, s } = await pronta();
    await s.saveBlock(m.ctx(DONO), { page: "triagem", go: "salvar", triage: triagem });
    await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A01: { text: "Academia Exemplo", base: textHash("") }, A02: { text: "Academia de bairro desde 2010", base: textHash("") }, A05: { text: "Piscina aquecida", base: textHash("") } } });
    await s.saveBlock(m.ctx(DONO), { page: "planos_matricula", go: "salvar", answers: { P06: { text: "Pix e cartão", base: textHash("") } } }); // reforçada
    await s.generate(m.ctx(DONO), semIA);
    return { m, s };
  }
  const decisoes = (m: ReturnType<typeof montar>) => Object.keys(((m.sessao().proposal as { review?: { decisions: object } }).review?.decisions) ?? {}).sort();
  it("a visão marca quais itens podem ir em lote: reforçado exige decisão individual", async () => {
    const { m, s } = await comProposta();
    const v = await s.getView(m.ctx(DONO));
    if (!v.available || !v.session?.proposal) throw new Error("sem proposta");
    const por = Object.fromEntries(v.session.proposal.items.map((i) => [i.id, i.bulk]));
    expect(por.A01).toEqual({ ok: true, decided: false });
    expect(por.A02).toEqual({ ok: true, decided: false });
    expect(por.P06).toMatchObject({ ok: false, decided: false });
  });
  it("aprovar marcados: aprova os livres, deixa o reforçado de fora (sem decidir nem confirmar) e conta quantos ficaram", async () => {
    const { m, s } = await comProposta();
    const r = await s.decideBulk(m.ctx(DONO), { action: "aprovar", ids: ["A01", "A02", "P06"] });
    expect(r).toEqual({ ok: true, done: 2, skipped: 1 });
    expect(decisoes(m)).toEqual(["A01", "A02"]);
    expect(m.sessao().status).toBe("proposto"); // P06 segue sem decisão: nada de revisado
    const d = (m.sessao().proposal as { review: { decisions: Record<string, { confirmed?: unknown; action: string }> } }).review.decisions;
    expect(d.A01).toMatchObject({ action: "aprovar", decided_by: DONO });
    expect(d.A01.confirmed).toBeUndefined();
    expect(m.tables.brain_items).toHaveLength(0); // aprovar em lote não aplica nada ao Cérebro
  });
  it("aprovar todos os livres aprova só os livres; e depois decidir o reforçado individualmente, com a confirmação, completa a revisão", async () => {
    const { m, s } = await comProposta();
    expect(await s.decideBulk(m.ctx(DONO), { action: "aprovar", ids: [], allEligible: true })).toMatchObject({ ok: true, done: 3 });
    expect(decisoes(m)).toEqual(["A01", "A02", "A05"]);
    await s.decide(m.ctx(DONO), "P06", { action: "aprovar", confirm: true });
    expect(m.sessao().status).toBe("revisado");
    expect(await s.applyAll(m.ctx(DONO))).toMatchObject({ ok: true });
    expect(m.tables.brain_items.map((b) => b.key).sort()).toEqual(["diferenciais", "nome_comercial", "pagamento", "sobre"]);
  });
  it("recusar marcados recusa também o reforçado (recusar é sempre seguro), e a revisão pode fechar", async () => {
    const { m, s } = await comProposta();
    expect(await s.decideBulk(m.ctx(DONO), { action: "recusar", ids: ["P06", "A05"] })).toEqual({ ok: true, done: 2, skipped: 0 });
    expect(decisoes(m)).toEqual(["A05", "P06"]);
  });
  it("não sobrescreve uma decisão já tomada (um item recusado não vira aprovado em lote)", async () => {
    const { m, s } = await comProposta();
    await s.decide(m.ctx(DONO), "A01", { action: "recusar" });
    const r = await s.decideBulk(m.ctx(DONO), { action: "aprovar", ids: ["A01", "A02"] });
    expect(r).toEqual({ ok: true, done: 1, skipped: 1 });
    const d = (m.sessao().proposal as { review: { decisions: Record<string, { action: string }> } }).review.decisions;
    expect(d.A01.action).toBe("recusar");
    expect(d.A02.action).toBe("aprovar");
  });
  it("alerta de dado pessoal exige decisão individual: o lote não aprova um item com CPF", async () => {
    const { m, s } = await pronta();
    await s.saveBlock(m.ctx(DONO), { page: "triagem", go: "salvar", triage: triagem });
    await s.saveBlock(m.ctx(DONO), { page: "a_academia", go: "salvar", answers: { A02: { text: "Dona Ana, CPF 529.982.247-25", base: textHash("") }, A05: { text: "Piscina", base: textHash("") } } });
    await s.generate(m.ctx(DONO), semIA);
    expect(await s.decideBulk(m.ctx(DONO), { action: "aprovar", ids: ["A02", "A05"] })).toEqual({ ok: true, done: 1, skipped: 1 });
    expect(decisoes(m)).toEqual(["A05"]);
  });
  it("sem nada marcado, ou só itens que exigem decisão individual, responde com um motivo e não grava", async () => {
    const { m, s } = await comProposta();
    expect(await s.decideBulk(m.ctx(DONO), { action: "aprovar", ids: [] })).toEqual({ ok: false, error: "Marque pelo menos um item." });
    expect(await s.decideBulk(m.ctx(DONO), { action: "aprovar", ids: ["P06"] })).toMatchObject({ ok: false });
    expect(decisoes(m)).toEqual([]);
  });
  it("sem autorização para revisar, o lote é recusado", async () => {
    const { m, s } = await comProposta();
    for (const quem of [RECEPCAO, GERENTE]) expect(await s.decideBulk(m.ctx(quem), { action: "aprovar", ids: ["A01"] }), quem).toMatchObject({ ok: false });
    expect(decisoes(m)).toEqual([]);
  });
});
