// Onboarding Inteligente (F1), fatia 5: salvar respostas, guardar proposta, decidir item a item e APLICAR ao Cérebro (src/lib/onboarding-sessions-data.ts). O banco é falso, mas aplica
// os filtros e a checagem de versão, e registra qual conexão fez cada escrita: o Cérebro é escrito pela conexão do USUÁRIO (histórico e RLS) e a sessão pela do SERVIDOR.
import { describe, expect, it, vi } from "vitest";
import { emptyState, type Proposal, type ProposalItem } from "@/lib/onboarding-engine";
import type { Session } from "@/lib/onboarding-sessions-data";
import { fakeTables, type Row } from "../support/fake-db";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const CLIENTE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DONO = "11111111-1111-4111-8111-111111111111";
const GERENTE = "22222222-2222-4222-8222-222222222222";
const EQUIPE = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-10-24T12:00:00.000Z");
const ATE = "2026-10-30T12:00:00.000Z";
const lib = () => import("@/lib/onboarding-sessions-data");

const grant = (user: string, kind: "gerente" | "equipe_naya", scopes: string[], id = `g-${user.slice(0, 2)}`) => ({ id, grantee_user_id: user, grantee_kind: kind, scopes, granted_by: DONO, granted_at: NOW.toISOString(), expires_at: ATE });
const item = (extra: Partial<ProposalItem> = {}): ProposalItem => ({
  id: "A02", key: "sobre", layer: "identity", label: "O que a academia oferece?", text: "Academia de bairro desde 2010.", origin: "declarada_responsavel", by: DONO, at: NOW.toISOString(),
  confirmation: "padrao", needs_confirmation: false, change: "novo", previsto: false, alerts: [], from: ["A02"], ...extra,
});
const decisao = (extra: Row = {}) => ({ action: "aprovar", decided_by: DONO, decided_at: NOW.toISOString(), ...extra });
const confirmada = { confirmed: { by: DONO, by_kind: "empresa", at: NOW.toISOString() } };
const faq = (extra: Partial<ProposalItem> = {}) => item({ id: "F-1", key: null, layer: "faq", label: "Pergunta frequente", question: "Tem estacionamento?", text: "Sim, gratuito.", confirmation: "reforcada", needs_confirmation: true, from: ["F01"], ...extra });

function montar(opts: { items?: ProposalItem[]; decisions?: Record<string, Row>; status?: string; grants?: unknown[]; brain?: Row[]; offerings?: Row[]; sessao?: Row; failWrite?: (t: string, op: string, p: Row) => boolean } = {}) {
  const items = opts.items ?? [item()];
  const decisions = opts.decisions ?? Object.fromEntries(items.map((i) => [i.id, decisao(i.confirmation === "reforcada" ? confirmada : {})]));
  const f = fakeTables({
    roles: [{ id: "r-dono", client_id: CLIENTE, is_owner: true, perms: [] }, { id: "r-ger", client_id: CLIENTE, is_owner: false, perms: ["cerebro"] }, { id: "r-rec", client_id: CLIENTE, is_owner: false, perms: ["conversas"] }],
    members: [{ client_id: CLIENTE, user_id: DONO, role_id: "r-dono" }, { client_id: CLIENTE, user_id: GERENTE, role_id: "r-ger" }],
    naya_staff: [{ user_id: EQUIPE }],
    brain_items: opts.brain ?? [],
    offerings: opts.offerings ?? [],
    onboarding_sessions: [{
      id: "s1", client_id: CLIENTE, template_key: "academia", status: opts.status ?? "revisado", answers: {}, authorizations: opts.grants ?? [], cost_micros: 100, ai_provider: null,
      privacy_notice_version: null, privacy_notice_ack_by: null, privacy_notice_ack_at: null, updated_at: "2026-10-24T10:00:00.000Z", applied: null,
      proposal: { level: "basico", items, discarded: [], gaps: [], notes: [], review: { decisions } }, ...opts.sessao,
    }],
  }, { failWrite: opts.failWrite });
  const admin = f.client("admin") as never, user = f.client("user") as never;
  const sessao = () => f.tables.onboarding_sessions[0] as unknown as Session;
  const brain = () => f.tables.brain_items;
  const escritasBrain = () => f.log.filter((l) => l.table === "brain_items");
  return { ...f, admin, user, sessao, brain, escritasBrain };
}

describe("respostas e proposta", () => {
  const lido = { privacy_notice_version: "v1", privacy_notice_ack_by: DONO, privacy_notice_ack_at: "2026-10-24T09:00:00.000Z" };
  it("sem o aviso de privacidade lido, nenhuma resposta é aceita (a regra vale na camada de dados)", async () => {
    const m = montar({ status: "rascunho", sessao: { proposal: null } });
    const { saveInterviewState } = await lib();
    expect(await saveInterviewState(m.admin, m.sessao(), DONO, emptyState(), NOW)).toMatchObject({ ok: false, error: "Leia o aviso de privacidade antes de começar." });
    expect(m.log).toHaveLength(0);
  });
  it("o dono salva as respostas; havendo proposta, ela é descartada e a sessão volta para respondido", async () => {
    const m = montar({ status: "proposto", sessao: lido });
    const { saveInterviewState } = await lib();
    const r = await saveInterviewState(m.admin, m.sessao(), DONO, emptyState(), NOW);
    expect(r.ok).toBe(true);
    expect(m.sessao()).toMatchObject({ status: "respondido", proposal: null });
    expect(m.log.every((l) => l.client === "admin")).toBe(true);
  });
  it("gerente só preenche com autorização de preencher; sessão encerrada não aceita nada", async () => {
    const { saveInterviewState } = await lib();
    const sem = montar({ status: "rascunho", sessao: { proposal: null, ...lido } });
    expect((await saveInterviewState(sem.admin, sem.sessao(), GERENTE, emptyState(), NOW)).ok).toBe(false);
    expect(sem.log).toHaveLength(0);
    const com = montar({ status: "rascunho", sessao: { proposal: null, ...lido }, grants: [grant(GERENTE, "gerente", ["preencher"])] });
    expect((await saveInterviewState(com.admin, com.sessao(), GERENTE, emptyState(), NOW)).ok).toBe(true);
    const fechada = montar({ status: "aplicado", sessao: lido });
    expect(await saveInterviewState(fechada.admin, fechada.sessao(), DONO, emptyState(), NOW)).toMatchObject({ ok: false, error: "Esta sessão já foi encerrada." });
  });
  it("guarda a proposta com a revisão zerada, soma o custo e registra o provedor", async () => {
    const m = montar({ status: "respondido", sessao: { proposal: null } });
    const { storeProposal } = await lib();
    const p: Proposal = { level: "ia", items: [item()], discarded: [], gaps: [], notes: [], provider: "openai", cost_micros: 1200 };
    expect((await storeProposal(m.admin, m.sessao(), DONO, p, NOW)).ok).toBe(true);
    expect(m.sessao()).toMatchObject({ status: "proposto", ai_provider: "openai", cost_micros: 1300 });
    expect((m.sessao().proposal as { review: unknown }).review).toEqual({ decisions: {} });
    expect((await storeProposal(m.admin, m.sessao(), GERENTE, p, NOW)).ok).toBe(false); // sem autorização
  });
});

describe("decidir item a item", () => {
  const dois = () => [item(), item({ id: "H01", key: "horarios", label: "Horário", text: "Seg a sex 6h às 22h" })];
  it("grava a decisão com quem decidiu; a sessão só vira revisada quando TODOS os itens têm decisão", async () => {
    const m = montar({ items: dois(), decisions: {}, status: "proposto" });
    const { saveDecision } = await lib();
    expect((await saveDecision(m.admin, m.sessao(), DONO, "A02", { action: "aprovar" }, NOW)).ok).toBe(true);
    expect(m.sessao().status).toBe("proposto");
    expect((await saveDecision(m.admin, m.sessao(), DONO, "H01", { action: "recusar" }, NOW)).ok).toBe(true);
    expect(m.sessao().status).toBe("revisado");
    const rev = (m.sessao().proposal as { review: { decisions: Record<string, Row> } }).review.decisions;
    expect(rev.A02).toMatchObject({ action: "aprovar", decided_by: DONO });
    expect(rev.H01.action).toBe("recusar");
  });
  it("gerente autorizado só a preencher decide, mas não confirma item reforçado nem valida valor fora do catálogo", async () => {
    const m = montar({ items: [faq()], decisions: {}, status: "proposto", grants: [grant(GERENTE, "gerente", ["preencher"])] });
    const { saveDecision } = await lib();
    expect((await saveDecision(m.admin, m.sessao(), GERENTE, "F-1", { action: "aprovar", confirm: true }, NOW)).ok).toBe(false);
    expect((await saveDecision(m.admin, m.sessao(), GERENTE, "F-1", { action: "aprovar", ackCatalog: true }, NOW)).ok).toBe(false);
    expect((m.sessao().proposal as { review: { decisions: object } }).review.decisions).toEqual({});
    expect((await saveDecision(m.admin, m.sessao(), GERENTE, "F-1", { action: "aprovar" }, NOW)).ok).toBe(true); // aprovar sem confirmar pode
  });
  it("a confirmação é gravada pelo servidor, com o tipo certo (empresa ou equipe Naya) e a autorização usada", async () => {
    const dono = montar({ items: [faq()], decisions: {}, status: "proposto" });
    const { saveDecision } = await lib();
    await saveDecision(dono.admin, dono.sessao(), DONO, "F-1", { action: "aprovar", confirm: true }, NOW);
    const d1 = (dono.sessao().proposal as { review: { decisions: Record<string, Row> } }).review.decisions["F-1"];
    expect(d1.confirmed).toMatchObject({ by: DONO, by_kind: "empresa" });
    const eq = montar({ items: [faq()], decisions: {}, status: "proposto", grants: [grant(EQUIPE, "equipe_naya", ["preencher", "confirmar_reforcados"], "g-eq")] });
    await saveDecision(eq.admin, eq.sessao(), EQUIPE, "F-1", { action: "aprovar", confirm: true }, NOW);
    const d2 = (eq.sessao().proposal as { review: { decisions: Record<string, Row> } }).review.decisions["F-1"];
    expect(d2.confirmed).toMatchObject({ by: EQUIPE, by_kind: "equipe_naya", grant_id: "g-eq" });
  });
  it("decidir de novo SEM confirmar apaga a confirmação anterior (texto editado precisa de nova confirmação)", async () => {
    const m = montar({ items: [faq()], decisions: { "F-1": decisao(confirmada) }, status: "revisado" });
    const { saveDecision } = await lib();
    await saveDecision(m.admin, m.sessao(), DONO, "F-1", { action: "aprovar", text: "Sim, gratuito para alunos." }, NOW);
    const d = (m.sessao().proposal as { review: { decisions: Record<string, Row> } }).review.decisions["F-1"];
    expect(d.confirmed).toBeUndefined();
    expect(d.text).toBe("Sim, gratuito para alunos.");
  });
  it("item desconhecido, decisão inválida, sem proposta aberta e sem autorização são recusados sem gravar", async () => {
    const { saveDecision } = await lib();
    const m = montar({ status: "proposto", decisions: {} });
    expect((await saveDecision(m.admin, m.sessao(), DONO, "Z99", { action: "aprovar" }, NOW)).ok).toBe(false);
    expect((await saveDecision(m.admin, m.sessao(), DONO, "A02", { action: "apagar" as never }, NOW)).ok).toBe(false);
    expect((await saveDecision(m.admin, m.sessao(), GERENTE, "A02", { action: "aprovar" }, NOW)).ok).toBe(false);
    const sem = montar({ status: "respondido", sessao: { proposal: null } });
    expect(await saveDecision(sem.admin, sem.sessao(), DONO, "A02", { action: "aprovar" }, NOW)).toMatchObject({ ok: false, error: "Não há proposta aberta para revisar." });
    expect(m.log).toHaveLength(0);
  });
});

describe("aplicar ao Cérebro", () => {
  const aplicar = async (m: ReturnType<typeof montar>, quem = DONO) => (await lib()).applyReviewed({ admin: m.admin, user: m.user }, m.sessao(), quem, NOW);

  it("caminho feliz: o Cérebro é escrito pela conexão do USUÁRIO, a sessão pela do SERVIDOR, e fica o registro de quem aprovou e quem aplicou", async () => {
    const m = montar({ items: [item(), faq({ origin: "sugerida_ia" })] });
    const r = await aplicar(m);
    expect(r.ok).toBe(true);
    expect(m.escritasBrain().map((l) => l.client)).toEqual(["user", "user"]);
    expect(m.log.filter((l) => l.table === "onboarding_sessions").every((l) => l.client === "admin")).toBe(true);
    expect(m.brain()).toEqual([
      expect.objectContaining({ client_id: CLIENTE, key: "sobre", layer: "identity", answer: "Academia de bairro desde 2010.", source: "interview", approved: true, updated_by: DONO }),
      expect.objectContaining({ layer: "faq", question: "Tem estacionamento?", answer: "Sim, gratuito.", source: "suggested", approved: true, updated_by: DONO }),
    ]);
    expect(m.sessao().status).toBe("aplicado");
    const ap = m.sessao().applied as { applied_by: string; applied_by_kind: string; approved_by: string[]; results: { action: string }[]; applied_at: string };
    expect(ap).toMatchObject({ applied_by: DONO, applied_by_kind: "empresa", approved_by: [DONO], applied_at: NOW.toISOString() });
    expect(ap.results.map((x) => x.action)).toEqual(["criado", "criado"]);
    expect((m.sessao() as unknown as { applied_at: string }).applied_at).toBe(NOW.toISOString());
  });
  it("não aplica nada se a revisão não está completa, se falta decisão ou se há item bloqueado", async () => {
    const naoRevisada = montar({ status: "proposto" });
    expect(await aplicar(naoRevisada)).toMatchObject({ ok: false, error: "A revisão ainda não está completa." });
    const semDecisao = montar({ items: [item(), item({ id: "H01", key: "horarios", text: "Seg a sex" })], decisions: { A02: decisao() } });
    expect(await aplicar(semDecisao)).toMatchObject({ ok: false, error: "Há itens sem decisão." });
    const cpf = montar({ items: [item({ text: "Dono, CPF 529.982.247-25" })] });
    const r = await aplicar(cpf);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toMatch(/bloqueado/);
    const reforcadoSemConfirmar = montar({ items: [faq()], decisions: { "F-1": decisao() } });
    expect((await aplicar(reforcadoSemConfirmar)).ok).toBe(false);
    for (const m of [naoRevisada, semDecisao, cpf, reforcadoSemConfirmar]) { expect(m.escritasBrain(), "nada no Cérebro").toHaveLength(0); expect(m.sessao().status).not.toBe("aplicado"); }
  });
  it("quem pode aplicar: o dono; gerente ou equipe Naya só com o escopo aplicar; preencher não basta", async () => {
    const sem = montar({ grants: [grant(GERENTE, "gerente", ["preencher", "confirmar_reforcados"])] });
    expect(await aplicar(sem, GERENTE)).toMatchObject({ ok: false });
    expect(sem.escritasBrain()).toHaveLength(0);
    const ger = montar({ grants: [grant(GERENTE, "gerente", ["aplicar"], "g-ger")] });
    expect((await aplicar(ger, GERENTE)).ok).toBe(true);
    expect(ger.sessao().applied).toMatchObject({ applied_by: GERENTE, applied_by_kind: "empresa", grant_id: "g-ger" });
    expect(ger.brain()[0].updated_by).toBe(GERENTE);
    const eq = montar({ grants: [grant(EQUIPE, "equipe_naya", ["aplicar"], "g-eq")] });
    expect((await aplicar(eq, EQUIPE)).ok).toBe(true);
    expect(eq.sessao().applied).toMatchObject({ applied_by: EQUIPE, applied_by_kind: "equipe_naya", grant_id: "g-eq" });
    const semAutorizacao = montar();
    expect((await aplicar(semAutorizacao, EQUIPE)).ok).toBe(false); // ser da equipe Naya não basta
    expect((await aplicar(semAutorizacao, GERENTE)).ok).toBe(false); // ter cerebro não basta
  });
  it("NUNCA sobrescreve em silêncio: item divergente só é substituído se o Cérebro continua como a pessoa viu", async () => {
    const div = item({ change: "diverge", existing: "Texto antigo do Cérebro." });
    const ok = montar({ items: [div], decisions: { A02: decisao({ resolution: "substituir" }) }, brain: [{ id: "b1", client_id: CLIENTE, key: "sobre", answer: "Texto antigo do Cérebro.", updated_at: "2026-10-20T00:00:00.000Z" }] });
    expect((await aplicar(ok)).ok).toBe(true);
    expect(ok.brain()[0]).toMatchObject({ answer: "Academia de bairro desde 2010.", updated_by: DONO, source: "interview" });
    const mudou = montar({ items: [div], decisions: { A02: decisao({ resolution: "substituir" }) }, brain: [{ id: "b1", client_id: CLIENTE, key: "sobre", answer: "Alguém editou isto ontem.", updated_at: "2026-10-23T00:00:00.000Z" }] });
    const r = await aplicar(mudou);
    expect(r).toMatchObject({ ok: false });
    expect(mudou.brain()[0].answer).toBe("Alguém editou isto ontem."); // intocado
    expect(mudou.sessao().status).toBe("revisado");
    expect((mudou.sessao().proposal as { review: { last_attempt: { results: { action: string }[] } } }).review.last_attempt.results[0].action).toBe("conflito");
  });
  it("item novo na proposta, mas que passou a existir no Cérebro: não sobrescreve", async () => {
    const m = montar({ brain: [{ id: "b1", client_id: CLIENTE, key: "sobre", answer: "Criado por outra pessoa.", updated_at: "2026-10-23T00:00:00.000Z" }] });
    expect((await aplicar(m)).ok).toBe(false);
    expect(m.brain()[0].answer).toBe("Criado por outra pessoa.");
    expect(m.escritasBrain()).toHaveLength(0);
  });
  it("manter a resposta atual não grava; igual ao que já existe não grava", async () => {
    const manter = montar({ items: [item({ change: "diverge", existing: "Atual." })], decisions: { A02: decisao({ resolution: "manter" }) }, brain: [{ id: "b1", client_id: CLIENTE, key: "sobre", answer: "Atual.", updated_at: "x" }] });
    const r = await aplicar(manter);
    expect(r.ok && r.results).toEqual([]);
    expect(manter.escritasBrain()).toHaveLength(0);
    const igual = montar({ items: [item({ change: "igual" })], brain: [{ id: "b1", client_id: CLIENTE, key: "sobre", answer: "Academia de bairro desde 2010.", updated_at: "x" }] });
    expect((await aplicar(igual)).ok).toBe(true);
    expect(igual.escritasBrain()).toHaveLength(0);
  });
  it("FAQ que já existe no Cérebro não é duplicada", async () => {
    const m = montar({ items: [faq()], decisions: { "F-1": decisao(confirmada) }, brain: [{ id: "f1", client_id: CLIENTE, layer: "faq", question: "tem  estacionamento", answer: "já existe", updated_at: "x" }] });
    const r = await aplicar(m);
    expect(r.ok && r.results[0].action).toBe("duplicada");
    expect(m.brain()).toHaveLength(1);
  });
  it("academia em preparação grava o texto como previsto", async () => {
    const m = montar({ items: [item({ previsto: true })] });
    await aplicar(m);
    expect(m.brain()[0].answer).toBe("Previsto (a academia ainda não inaugurou): Academia de bairro desde 2010.");
  });
  it("preço fora do catálogo bloqueia; com a validação de quem confirma, aplica", async () => {
    const preco = item({ id: "P01", key: "planos", layer: "operations", text: "Mensal R$ 109,90", confirmation: "reforcada", needs_confirmation: true });
    const catalogo = [{ client_id: CLIENTE, active: true, name: "Mensal", price: "99.90", promo_price: null }];
    const bloqueado = montar({ items: [preco], decisions: { P01: decisao(confirmada) }, offerings: catalogo });
    const r = await aplicar(bloqueado);
    expect(!r.ok && r.error).toMatch(/P01/);
    expect(bloqueado.escritasBrain()).toHaveLength(0);
    const liberado = montar({ items: [preco], decisions: { P01: decisao({ ...confirmada, ack_catalog: true }) }, offerings: catalogo });
    expect((await aplicar(liberado)).ok).toBe(true);
    const outraEmpresa = montar({ items: [preco], decisions: { P01: decisao(confirmada) }, offerings: [{ ...catalogo[0], client_id: "outra" }] });
    expect((await aplicar(outraEmpresa)).ok).toBe(true); // catálogo de outra empresa não conta
  });
  it("falha ao gravar um item: os outros são gravados, a sessão segue em revisão e a nova tentativa reconhece o que já foi gravado", async () => {
    let quebrar = true;
    const a = item(), b = item({ id: "H01", key: "horarios", layer: "operations", label: "Horário", text: "Seg a sex 6h às 22h" });
    const m = montar({ items: [a, b], failWrite: (t, op, p) => quebrar && t === "brain_items" && op === "insert" && p.key === "horarios" });
    const r1 = await aplicar(m);
    expect(r1).toMatchObject({ ok: false });
    expect(!r1.ok && r1.results?.map((x) => x.action)).toEqual(["criado", "falhou"]);
    expect(m.sessao().status).toBe("revisado");
    expect(m.brain().map((x) => x.key)).toEqual(["sobre"]);
    quebrar = false;
    const r2 = await aplicar(m);
    expect(r2.ok && r2.results.map((x) => x.action)).toEqual(["igual", "criado"]);
    expect(m.brain()).toHaveLength(2); // sem duplicar
    expect(m.sessao().status).toBe("aplicado");
  });
  it("aplicar duas vezes não duplica: depois de aplicada, a sessão não aceita de novo", async () => {
    const m = montar({ items: [item(), faq()], decisions: { A02: decisao(), "F-1": decisao(confirmada) } });
    expect((await aplicar(m)).ok).toBe(true);
    const antes = m.brain().length;
    expect(await aplicar(m)).toMatchObject({ ok: false, error: "A revisão ainda não está completa." });
    expect(m.brain()).toHaveLength(antes);
  });
});
