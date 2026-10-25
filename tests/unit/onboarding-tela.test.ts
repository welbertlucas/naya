// Onboarding Inteligente (F1), fatia 7: a tela (src/components/onboarding-view.tsx). Renderiza o componente de apresentação no servidor (sem navegador) com visões montadas à mão e
// confere o que aparece, o que NÃO aparece e a ordem (o aviso de privacidade e a orientação vêm antes dos campos). Não cobre aparência (cores e espaçamento): isso é visual.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OnboardingView, type Actions } from "@/components/onboarding-view";
import { PRIVACY_GUIDANCE, PRIVACY_NOTICE_PARAGRAPHS } from "@/lib/onboarding-copy";
import type { ItemView, SessionView, View } from "@/lib/onboarding-service";

const NOW = new Date("2026-10-24T12:00:00.000Z");
const noop = () => undefined;
const actions: Actions = { start: noop, acknowledge: noop, answer: noop, generate: noop, decide: noop, apply: noop, grant: noop, revoke: noop };
// O React escreve os atributos em ordem própria: os testes olham a tag inteira, nunca a ordem.
const botao = (h: string, texto: string) => (h.match(new RegExp(`<button[^>]*>${texto}</button>`)) ?? [])[0];
const desabilitado = (h: string, texto: string) => { const b = botao(h, texto); if (!b) throw new Error(`sem botão "${texto}"`); return /\sdisabled=""/.test(b); };
const tag = (h: string, re: RegExp) => (h.match(re) ?? [])[0] ?? "";
const html = (view: View, aviso?: string) => renderToStaticMarkup(createElement(OnboardingView, { slug: "academia-exemplo", clientName: "Academia Exemplo", view, aviso, actions, now: NOW }));

const meta = { key: "academia", name: "Academia" };
const progress = { total: 42, done: 3, essentialsTotal: 17, essentialsDone: 3, gaps: [] };
const triage = { kind: "triage", triage: { id: "S1", label: "A academia já está funcionando?", options: [{ value: "funcionando", label: "Já está funcionando" }, { value: "preparacao", label: "Ainda em preparação" }] } } as const;
const question = (over: Record<string, unknown> = {}) => ({ kind: "question", question: { id: "A02", key: "sobre", layer: "identity", label: "O que a academia oferece?", hint: "Em poucas frases: o que é.", required: "essencial", confirmation: "padrao", kind: "adaptada", section: "a_academia", sectionTitle: "A academia", ...over } }) as never;
const dono = { isOwner: true, canFill: true, canConfirm: true, canApply: true };
const ack = { current: "v1", version: "v1", ackAt: NOW.toISOString(), needsAck: false };
const session = (over: Partial<SessionView> = {}): View => ({
  available: true, canStart: false, template: meta,
  session: { id: "s1", status: "rascunho", privacy: ack, role: dono, step: triage as never, progress, answeredCount: 0, proposal: null, grants: null, applied: null, ...over },
});
const item = (over: Partial<ItemView> = {}): ItemView => ({
  id: "A02", key: "sobre", layer: "identity", label: "O que a academia oferece?", text: "Academia de bairro desde 2010.", origin: "declarada_responsavel", by: "u", at: NOW.toISOString(),
  confirmation: "padrao", needs_confirmation: false, change: "novo", previsto: false, alerts: [], from: ["A02"], verdict: { state: "bloqueado", reasons: ["Falta decidir: aprovar ou recusar."] }, ...over,
});
const proposal = (items: ItemView[], summary: Partial<NonNullable<SessionView["proposal"]>["summary"]> = {}) => ({
  level: "basico" as const, notes: [], discarded: [], gaps: [], items, summary: { decided: 0, total: items.length, allDecided: false, blocked: items.length, canApply: false, ...summary },
});

describe("antes de começar", () => {
  it("indisponível: só o motivo, sem formulário nenhum", () => {
    const h = html({ available: false, reason: "O onboarding ainda não está disponível." });
    expect(h).toContain("O onboarding ainda não está disponível.");
    expect(h).not.toContain("<form");
  });
  it("sem sessão: o dono vê o botão de iniciar; os demais veem a explicação e nenhum botão", () => {
    const dono = html({ available: true, template: meta, session: null, canStart: true, lastApplied: null });
    expect(dono).toContain("Iniciar o onboarding");
    const outro = html({ available: true, template: meta, session: null, canStart: false, lastApplied: null });
    expect(outro).toContain("Só o dono da empresa inicia o onboarding");
    expect(outro).not.toContain("<form");
    expect(html({ available: true, template: meta, session: null, canStart: true, lastApplied: { at: "2026-10-20T10:00:00.000Z", by_kind: "empresa" } })).toContain("foi aplicado ao Cérebro em");
  });
  it("mostra o aviso aparecido na URL, e escapa o texto (nada de HTML do aviso vira marcação)", () => {
    const h = html({ available: false, reason: "x" }, "<script>alert(1)</script>");
    expect(h).toContain("&lt;script&gt;");
    expect(h).not.toContain("<script>alert");
  });
});

describe("aviso de privacidade antes de qualquer pergunta", () => {
  it("enquanto o aviso não foi lido, mostra o texto e o botão, e NÃO mostra nenhum campo de resposta", () => {
    const h = html(session({ privacy: { ...ack, needsAck: true, version: null, ackAt: null } }));
    for (const p of PRIVACY_NOTICE_PARAGRAPHS) expect(h).toContain(p.slice(0, 60));
    expect(h).toContain("Li o aviso e quero continuar");
    expect(h).toContain('href="/privacidade"');
    expect(h).not.toContain("<textarea");
    expect(h).not.toContain("Gerar a proposta");
  });
  it("quem não pode preencher vê o aviso, mas sem o botão de aceitar", () => {
    const h = html(session({ privacy: { ...ack, needsAck: true, version: null, ackAt: null }, role: { ...dono, isOwner: false, canFill: false, canConfirm: false, canApply: false } }));
    expect(h).not.toContain("Li o aviso e quero continuar");
    expect(h).toContain("precisa ler este aviso");
  });
});

describe("a entrevista", () => {
  it("triagem: pergunta curta com opções e os campos escondidos certos", () => {
    const h = html(session());
    expect(h).toContain("A academia já está funcionando?");
    expect(h).toContain('type="radio"');
    expect(h).toContain('name="id" value="S1"');
    expect(h).toContain('name="kind" value="triage"');
    expect(h).toContain('name="slug" value="academia-exemplo"');
  });
  it("pergunta: a orientação sobre dados de terceiros aparece ANTES do campo de texto, e há as saídas certas", () => {
    const h = html(session({ step: question() }));
    expect(h.indexOf(PRIVACY_GUIDANCE)).toBeGreaterThan(-1);
    expect(h.indexOf(PRIVACY_GUIDANCE)).toBeLessThan(h.indexOf("<textarea"));
    expect(h).toContain("Em poucas frases: o que é.");
    expect(h).toContain("Salvar e continuar");
    expect(h).toContain("Pular por enquanto");
    expect(h).not.toContain("Não se aplica"); // essencial não pode
    expect(html(session({ step: question({ required: "opcional" }) }))).toContain("Não se aplica");
    expect(html(session({ step: question({ confirmation: "reforcada" }) }))).toContain("Confirmação do dono");
  });
  it("a orientação também aparece antes do campo da pergunta frequente", () => {
    const h = html(session({ step: question() }));
    const faq = h.slice(h.indexOf("Adicionar uma pergunta frequente"));
    expect(faq.indexOf(PRIVACY_GUIDANCE)).toBeLessThan(faq.indexOf("<textarea"));
  });
  it("sem etapa pendente avisa que terminou; gerar proposta só habilita com alguma resposta", () => {
    expect(html(session({ step: null, answeredCount: 5 }))).toContain("Você respondeu tudo o que era necessário");
    expect(desabilitado(html(session({ answeredCount: 0 })), "Gerar a proposta")).toBe(true);
    expect(desabilitado(html(session({ answeredCount: 2 })), "Gerar a proposta")).toBe(false);
  });
  it("quem só acompanha (sem autorização) vê o progresso e uma explicação, mas nenhum campo", () => {
    const h = html(session({ role: { isOwner: false, canFill: false, canConfirm: false, canApply: false } }));
    expect(h).toContain("Somente leitura");
    expect(h).toContain("o preenchimento é do dono ou de quem ele autorizar");
    expect(h).not.toContain("<textarea");
    expect(h).not.toContain("<form");
  });
  it("nunca exibe dados de outras empresas ou ids internos de pessoas", () => {
    const h = html(session({ step: question() }));
    expect(h).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/); // nenhum uuid na página
  });
});

describe("revisão da proposta", () => {
  it("cada item tem texto editável, Aprovar e Recusar, a origem e o motivo do bloqueio", () => {
    const h = html(session({ status: "proposto", proposal: proposal([item()]) }));
    expect(h).toContain("Revisão da proposta");
    expect(h).toContain("Academia de bairro desde 2010.");
    expect(h).toContain("Escrito pela empresa");
    expect(h).toContain("Falta decidir: aprovar ou recusar.");
    expect(botao(h, "Aprovar")).toContain('value="aprovar"');
    expect(botao(h, "Aprovar")).toContain('name="action"');
    expect(botao(h, "Recusar")).toContain('value="recusar"');
    expect(botao(h, "Recusar")).toContain("formNoValidate"); // recusar não exige o texto preenchido
    expect(h).toContain('name="item" value="A02"');
  });
  it("divergência com o Cérebro mostra o texto atual e exige escolher manter ou substituir", () => {
    const h = html(session({ status: "proposto", proposal: proposal([item({ change: "diverge", existing: "Texto antigo do Cérebro." })]) }));
    expect(h).toContain("Já no Cérebro:");
    expect(h).toContain("Texto antigo do Cérebro.");
    expect(h).toContain('name="resolution" value="manter"');
    expect(h).toContain('name="resolution" value="substituir"');
    expect(html(session({ status: "proposto", proposal: proposal([item()]) }))).not.toContain('name="resolution"');
  });
  it("confirmar e validar valor fora do catálogo só aparecem para quem tem esse escopo", () => {
    const reforcado = item({ confirmation: "reforcada", verdict: { state: "bloqueado", reasons: ["Falta a confirmação do dono."], conflict: ["109,90"] } });
    const com = html(session({ status: "proposto", proposal: proposal([reforcado]) }));
    expect(com).toContain('name="confirm"');
    expect(com).toContain('name="ack_catalog"');
    expect(com).toContain("R$ 109,90");
    const sem = html(session({ status: "proposto", role: { ...dono, isOwner: false, canConfirm: false }, proposal: proposal([reforcado]) }));
    expect(sem).not.toContain('name="confirm"');
    expect(sem).not.toContain('name="ack_catalog"');
  });
  it("e-mail ou telefone fora de contato: pede para confirmar que é profissional; CPF não tem essa saída", () => {
    const email = item({ alerts: [{ kind: "email", note: "Há um e-mail." }], verdict: { state: "bloqueado", reasons: ["Há um e-mail. Se for um contato profissional, confirme."] } });
    expect(html(session({ status: "proposto", proposal: proposal([email]) }))).toContain('name="ack_alerts"');
    const cpf = item({ alerts: [{ kind: "cpf", note: "Parece um CPF." }], verdict: { state: "bloqueado", reasons: ["Parece um CPF. A Naya não precisa dele: remova antes de aprovar."] } });
    const h = html(session({ status: "proposto", proposal: proposal([cpf]) }));
    expect(h).not.toContain('name="ack_alerts"');
    expect(h).toContain("remova antes de aprovar");
  });
  it("texto do item com HTML é escapado", () => {
    const h = html(session({ status: "proposto", proposal: proposal([item({ text: "<img src=x onerror=alert(1)>" })]) }));
    expect(h).not.toContain("<img src=x");
    expect(h).toContain("&lt;img");
  });
  it("aplicar: desabilitado e com o motivo enquanto falta decidir ou há bloqueio; habilitado só quando pode", () => {
    const pendente = html(session({ status: "proposto", proposal: proposal([item(), item({ id: "H01" })], { decided: 1 }) }));
    expect(desabilitado(pendente, "Aplicar ao Cérebro")).toBe(true);
    expect(pendente).toContain("Falta decidir 1 item(ns).");
    const bloqueado = html(session({ status: "revisado", proposal: proposal([item()], { decided: 1, allDecided: true, blocked: 1 }) }));
    expect(desabilitado(bloqueado, "Aplicar ao Cérebro")).toBe(true);
    expect(bloqueado).toContain("bloqueado(s)");
    const pronto = html(session({ status: "revisado", proposal: proposal([item({ verdict: { state: "aplicar", reasons: [], final: "x" } })], { decided: 1, allDecided: true, blocked: 0, canApply: true }) }));
    expect(desabilitado(pronto, "Aplicar ao Cérebro")).toBe(false);
    const semDireito = html(session({ status: "revisado", role: { ...dono, isOwner: false, canApply: false }, proposal: proposal([item({ verdict: { state: "aplicar", reasons: [], final: "x" } })], { decided: 1, allDecided: true, blocked: 0, canApply: true }) }));
    expect(desabilitado(semDireito, "Aplicar ao Cérebro")).toBe(true);
    expect(semDireito).toContain("Você não tem autorização para aplicar.");
  });
  it("itens descartados e notas aparecem, com a razão em português", () => {
    const p = { ...proposal([item()]), notes: ["2 resposta(s) com possível dado pessoal não foram enviadas à IA."], discarded: [{ id: "V01", reason: "instrucao_negar_ia" as const, note: "Resposta com instrução para negar ser IA: descartada." }] };
    const h = html(session({ status: "proposto", proposal: p }));
    expect(h).toContain("não foram enviadas à IA");
    expect(h).toContain("Tinha uma instrução para negar ser IA");
  });
});

describe("quem pode ajudar (só o dono)", () => {
  const g = (over: Record<string, unknown>) => ({ id: "g1", grantee_user_id: "00000000-0000-4000-8000-000000000001", grantee_kind: "gerente", scopes: ["preencher", "aplicar"], granted_by: "u", granted_at: NOW.toISOString(), expires_at: "2026-10-30T12:00:00.000Z", label: "Gerente Beto", ...over }) as never;
  it("o dono vê as autorizações pelo nome (nunca pelo id), o que cada uma permite, a validade e o botão de revogar só nas ativas", () => {
    const h = html(session({ grants: [g({}), g({ id: "g2", label: "Equipe Naya", grantee_kind: "equipe_naya", revoked_at: NOW.toISOString(), revoked_reason: "revogada" }), g({ id: "g3", label: "Gerente Carla", expires_at: "2026-10-01T00:00:00.000Z" })] }));
    expect(h).toContain("Gerente Beto");
    expect(h).toContain("Preencher o questionário, Aplicar ao Cérebro");
    expect(h).toContain("Ativa");
    expect(h).toContain("Revogada");
    expect(h).toContain("Vencida");
    expect((h.match(/>Revogar</g) ?? []).length).toBe(1);
    expect(h).not.toMatch(/00000000-0000-4000-8000-000000000001/);
  });
  it("o formulário de autorizar tem tipo, e-mail, validade e os três escopos, com só \"preencher\" marcado", () => {
    const h = html(session({ grants: [] }));
    expect(h).toContain('name="email"');
    expect(h).toContain('name="days"');
    expect(h).toContain('value="gerente"');
    expect(h).toContain('value="equipe_naya"');
    for (const s of ["preencher", "aplicar", "confirmar_reforcados"]) expect(tag(h, new RegExp(`<input[^>]*name="scopes"[^>]*value="${s}"[^>]*>`)), s).not.toBe("");
    expect(tag(h, /<input[^>]*value="preencher"[^>]*>/)).toContain('checked=""');
    expect(tag(h, /<input[^>]*value="aplicar"[^>]*>/)).not.toContain("checked");
    expect(tag(h, /<input[^>]*value="confirmar_reforcados"[^>]*>/)).not.toContain("checked");
  });
  it("quem não é o dono não vê a seção (grants nulo): nem lista, nem formulário de autorizar", () => {
    const h = html(session({ grants: null, role: { isOwner: false, canFill: true, canConfirm: false, canApply: false } }));
    expect(h).not.toContain("Quem pode ajudar");
    expect(h).not.toContain('name="email"');
  });
});
