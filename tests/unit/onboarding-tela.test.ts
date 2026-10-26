// Onboarding Inteligente (F1), fatia 7: a tela (src/components/onboarding-view.tsx). Renderiza o componente de apresentação no servidor (sem navegador) com visões montadas à mão e
// confere o que aparece, o que NÃO aparece e a ordem (o aviso de privacidade e a orientação vêm antes dos campos). Não cobre aparência (cores e espaçamento): isso é visual.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OnboardingView, type Actions } from "@/components/onboarding-view";
import { PRIVACY_GUIDANCE, PRIVACY_NOTICE_PARAGRAPHS } from "@/lib/onboarding-copy";
import type { ItemView, PageNav, PageView, QuestionView, SessionView, View } from "@/lib/onboarding-service";

const NOW = new Date("2026-10-24T12:00:00.000Z");
const noop = () => undefined;
const actions: Actions = { start: noop, acknowledge: noop, answer: noop, saveBlock: noop, generate: noop, decide: noop, decideBulk: noop, apply: noop, grant: noop, revoke: noop };
// O React escreve os atributos em ordem própria: os testes olham a tag inteira, nunca a ordem.
const botao = (h: string, texto: string) => (h.match(new RegExp(`<button[^>]*>${texto}</button>`)) ?? [])[0];
const desabilitado = (h: string, texto: string) => { const b = botao(h, texto); if (!b) throw new Error(`sem botão "${texto}"`); return /\sdisabled=""/.test(b); };
const tag = (h: string, re: RegExp) => (h.match(re) ?? [])[0] ?? "";
const html = (view: View, aviso?: string) => renderToStaticMarkup(createElement(OnboardingView, { slug: "academia-exemplo", clientName: "Academia Exemplo", view, aviso, actions, now: NOW }));

const meta = { key: "academia", name: "Academia" };
const progress = { total: 41, done: 3, essentialsTotal: 17, essentialsDone: 3, gaps: [] as string[] };
const triage = { kind: "triage", triage: { id: "S1", label: "A academia já está funcionando?", options: [{ value: "funcionando", label: "Já está funcionando" }, { value: "preparacao", label: "Ainda em preparação" }] } } as const;
const navFor = (current: string, over: Record<string, Partial<PageNav>> = {}): PageNav[] => [
  { key: "triagem", title: "Primeiros passos", done: 0, total: 5, missing: 5, open: true, current: current === "triagem" },
  { key: "a_academia", title: "A academia", done: 1, total: 9, missing: 3, open: false, current: current === "a_academia" },
  { key: "gerar", title: "Gerar a proposta", done: 0, total: 0, missing: 0, open: false, current: current === "gerar" },
].map((n) => ({ ...n, ...(over[n.key] ?? {}) }));
const pageTriage: PageView = { key: "triagem", title: "Primeiros passos", intro: "Respostas curtas.", kind: "triage", prev: null, next: "a_academia", clamped: false, missing: [{ id: "S1", label: "A academia já está funcionando?" }],
  triage: [{ id: "S1", label: "A academia já está funcionando?", options: [{ value: "funcionando", label: "Já está funcionando" }, { value: "preparacao", label: "Ainda em preparação" }], value: null }, { id: "S2", label: "Há outras unidades?", options: [{ value: "sim", label: "Sim" }, { value: "nao", label: "Não" }], value: "nao" }] };
const qv = (over: Partial<QuestionView> = {}): QuestionView => ({ id: "A02", label: "Apresentação da academia", hint: "Em poucas frases: quem é.", required: "essencial", confirmation: "padrao", essential: true, text: "", na: false, base: "0", inBrain: false, brainText: "", ...over });
const pageQuestions = (qs: QuestionView[], over: Partial<PageView> = {}): PageView => ({ key: "a_academia", title: "A academia", intro: "Quem é a academia.", kind: "questions", prev: "triagem", next: "gerar", clamped: false, missing: [], questions: qs, ...over });
const dono = { isOwner: true, canFill: true, canConfirm: true, canApply: true };
const ack = { current: "v1", version: "v1", ackAt: NOW.toISOString(), needsAck: false };
const session = (over: Partial<SessionView> = {}): View => ({
  available: true, canStart: false, template: meta,
  session: { id: "s1", status: "rascunho", privacy: ack, role: dono, step: triage as never, progress, answeredCount: 0, pages: navFor("triagem"), page: pageTriage, proposal: null, grants: null, applied: null, ...over },
});
const item = (over: Partial<ItemView> = {}): ItemView => ({
  id: "A02", key: "sobre", layer: "identity", label: "O que a academia oferece?", text: "Academia de bairro desde 2010.", origin: "declarada_responsavel", by: "u", at: NOW.toISOString(),
  confirmation: "padrao", needs_confirmation: false, change: "novo", previsto: false, alerts: [], from: ["A02"], verdict: { state: "bloqueado", reasons: ["Falta decidir: aprovar ou recusar."] }, bulk: { ok: true, decided: false }, ...over,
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

describe("a entrevista por páginas", () => {
  it("triagem: todas as perguntas curtas na mesma página, com opções e as respostas atuais marcadas", () => {
    const h = html(session());
    expect(h).toContain("A academia já está funcionando?");
    expect(h).toContain("Há outras unidades?");
    expect(h).toContain('name="triage_S1"');
    expect(tag(h, /<input[^>]*name="triage_S2"[^>]*value="nao"[^>]*>/)).toContain('checked=""');
    expect(tag(h, /<input[^>]*name="triage_S1"[^>]*value="funcionando"[^>]*>/)).not.toContain("checked");
    expect(h).toContain('name="page" value="triagem"');
    expect(h).toContain('name="slug" value="academia-exemplo"');
  });
  it("mostra o total real de perguntas e quantas já foram respondidas, não só as essenciais", () => {
    const h = html(session());
    expect(h).toContain("3 de 41 perguntas respondidas");
    expect(h).toContain("3 de 17 essenciais");
  });
  it("a página mostra várias perguntas de uma vez, cada uma com a dica, a marca de obrigatória e o campo ligado ao rótulo", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv(), qv({ id: "A05", label: "Estrutura e diferenciais", required: "opcional", essential: false, hint: "Áreas e método." })]) }));
    expect(h).toContain("1. Apresentação da academia");
    expect(h).toContain("2. Estrutura e diferenciais");
    expect(h).toContain("Obrigatória");
    expect((h.match(/<textarea/g) ?? []).length).toBe(2);
    expect(h).toContain('for="text_A02"');
    expect(tag(h, /<textarea[^>]*id="text_A02"[^>]*>/)).toContain('name="text_A02"');
    expect(tag(h, /<input[^>]*name="base_A02"[^>]*>/)).toContain('type="hidden"');
  });
  it("a orientação sobre dados de terceiros aparece ANTES dos campos de texto", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv()]) }));
    expect(h.indexOf(PRIVACY_GUIDANCE)).toBeGreaterThan(-1);
    expect(h.indexOf(PRIVACY_GUIDANCE)).toBeLessThan(h.indexOf("<textarea"));
    expect(h).toContain("Sem dados pessoais de alunos, clientes ou colaboradores.");
  });
  it("pergunta que já está no Cérebro mostra o texto atual, para atualizar, com o botão de usar como ponto de partida", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv({ inBrain: true, brainText: "Academia de bairro desde 2010." })]) }));
    expect(h).toContain("Ver o que já está no Cérebro");
    expect(h).toContain("Academia de bairro desde 2010.");
    expect(h).toContain(">Usar como ponto de partida<");
    expect(html(session({ pages: navFor("a_academia"), page: pageQuestions([qv()]) }))).not.toContain("Ver o que já está no Cérebro");
  });
  it("não se aplica só aparece para pergunta que não é essencial e ainda sem resposta; essencial nunca", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv(), qv({ id: "A05", required: "opcional", essential: false }), qv({ id: "A06", required: "opcional", essential: false, text: "Já escrito." })]) }));
    expect(h).not.toContain('name="na_A02"');
    expect(h).toContain('name="na_A05"');
    expect(h).not.toContain('name="na_A06"');
  });
  it("resposta existente vem preenchida, nunca vazia (editar não apaga)", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv({ text: "Academia de bairro desde 2010.", base: "abc" })]) }));
    expect(h).toContain("Academia de bairro desde 2010.</textarea>");
    expect(tag(h, /<input[^>]*name="base_A02"[^>]*>/)).toContain('value="abc"');
    expect(h).toContain("Respondida");
  });
  it("botões: Salvar, Salvar e continuar e Voltar; o Voltar some na primeira página", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv()]) }));
    expect(botao(h, "Salvar e continuar")).toContain('value="continuar"');
    expect(botao(h, "Salvar")).toContain('value="salvar"');
    expect(h).toContain('href="/c/academia-exemplo/onboarding?pagina=triagem"');
    expect(h).toContain(">Voltar<");
    expect(html(session())).not.toContain(">Voltar<");
  });
  it("lista o que falta responder na página e avisa quando tentou pular etapa", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv()], { missing: [{ id: "A02", label: "Apresentação da academia" }], clamped: true }) }));
    expect(h).toContain("Falta responder: Apresentação da academia.");
    expect(h).toContain("Termine as perguntas obrigatórias desta etapa");
  });
  it("as etapas à frente de uma obrigatória pendente ficam sem link; as liberadas e as anteriores têm link", () => {
    const h = html(session());
    expect(h).toContain('href="/c/academia-exemplo/onboarding?pagina=triagem"');
    expect(h).not.toContain('href="/c/academia-exemplo/onboarding?pagina=a_academia"');
    const livre = html(session({ pages: navFor("a_academia", { a_academia: { open: true }, gerar: { open: true } }), page: pageQuestions([qv()]) }));
    expect(livre).toContain('href="/c/academia-exemplo/onboarding?pagina=gerar"');
  });
  it("a pergunta do tom da Naya traz exemplos para usar (descontraído, formal, com emojis)", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv({ id: "V01", label: "Como a Naya deve soar?" })]) }));
    for (const t of ["Descontraído", "Formal", "Com emojis"]) expect(h).toContain(`>${t}<`);
    expect(html(session({ pages: navFor("a_academia"), page: pageQuestions([qv()]) }))).not.toContain(">Descontraído<");
  });
  it("com proposta pronta, mudar resposta exige marcar que concorda em descartá-la, e o aviso aparece", () => {
    const base = { pages: navFor("a_academia"), page: pageQuestions([qv()]) };
    const com = html(session({ ...base, status: "proposto", proposal: proposal([item()]) }));
    expect(com).toContain('name="discard_proposal"');
    expect(com).toContain("descarta a proposta atual");
    expect(html(session(base))).not.toContain('name="discard_proposal"');
  });
  it("página de gerar: habilita só com alguma resposta, avisa as obrigatórias pendentes e não tem campo de texto", () => {
    const g = (answeredCount: number, gaps: string[]) => html(session({ pages: navFor("gerar", { gerar: { open: true } }), page: { key: "gerar", title: "Gerar a proposta", intro: "x", kind: "generate", prev: "a_academia", next: null, clamped: false, missing: [] }, answeredCount, progress: { ...progress, gaps } }));
    expect(desabilitado(g(0, []), "Gerar a proposta")).toBe(true);
    expect(desabilitado(g(2, []), "Gerar a proposta")).toBe(false);
    expect(g(2, [])).toContain("Você respondeu tudo o que é obrigatório");
    expect(g(2, ["A02"])).toContain("Ainda faltam perguntas obrigatórias: A02");
    expect(g(2, [])).not.toContain("<textarea");
  });
  it("etapa de perguntas frequentes: sem campo de resposta no formulário, com Voltar e Continuar, e o bloco de adicionar já aberto", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([], { key: "perguntas_frequentes", prev: "triagem", next: "gerar", faqs: [] }) }));
    expect(h).not.toContain('id="onb-page-form"');
    expect(tag(h, /<a[^>]*>Continuar<\/a>/)).toContain("pagina=gerar");
    expect(h).toContain(">Voltar<");
    expect(tag(h, /<details[^>]*>/)).toContain("open");
    expect(h).not.toContain("Salvar e continuar");
  });
  it("a página de perguntas tem o formulário com id fixo (usado para guardar o rascunho)", () => {
    expect(html(session({ pages: navFor("a_academia"), page: pageQuestions([qv()]) }))).toContain('id="onb-page-form"');
  });
  it("Fazer depois leva para o início da empresa, sem bloquear nada, na entrevista e no começo", () => {
    expect(tag(html(session()), /<a[^>]*>Fazer depois<\/a>/)).toContain('href="/c/academia-exemplo"');
    expect(tag(html({ available: true, template: meta, session: null, canStart: true, lastApplied: null }), /<a[^>]*>Fazer depois<\/a>/)).toContain('href="/c/academia-exemplo"');
  });
  it("pergunta frequente: a orientação também vem antes do campo, e a lista das já existentes aparece", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv()], { faqs: [{ question: "Qual o horário?" }] }) }));
    const faq = h.slice(h.indexOf("Adicionar uma pergunta frequente"));
    expect(faq).toContain("Qual o horário?");
    expect(faq.indexOf(PRIVACY_GUIDANCE)).toBeLessThan(faq.indexOf("<textarea"));
  });
  it("quem só acompanha (sem autorização) vê o progresso e uma explicação, mas nenhum campo", () => {
    const h = html(session({ role: { isOwner: false, canFill: false, canConfirm: false, canApply: false } }));
    expect(h).toContain("Somente leitura");
    expect(h).toContain("o preenchimento é do dono ou de quem ele autorizar");
    expect(h).not.toContain("<textarea");
    expect(h).not.toContain("<form");
  });
  it("nunca exibe dados de outras empresas ou ids internos de pessoas", () => {
    const h = html(session({ pages: navFor("a_academia"), page: pageQuestions([qv()]) }));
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
  it("revisão em lote: todo item ainda sem decisão tem a mesma caixa de marcar; os que exigem decisão individual vêm sinalizados, e o botão de aprovar os livres conta só os livres", () => {
    const livre = item({ id: "A02" });
    const reforcado = item({ id: "P01", label: "Planos e preços", confirmation: "reforcada", bulk: { ok: false, decided: false, why: "Falta a confirmação do dono." } });
    const decidido = item({ id: "H01", label: "Horário", bulk: { ok: false, decided: true } });
    const h = html(session({ status: "proposto", proposal: proposal([livre, reforcado, decidido]) }));
    expect((h.match(/<input[^>]*form="bulk-form"[^>]*name="ids"[^>]*>/g) ?? []).length + (h.match(/<input[^>]*name="ids"[^>]*form="bulk-form"[^>]*>/g) ?? []).length).toBe(2);
    expect(tag(h, /<input[^>]*value="P01"[^>]*form="bulk-form"[^>]*>|<input[^>]*form="bulk-form"[^>]*value="P01"[^>]*>/)).not.toContain("disabled");
    expect(h).toContain("Decisão individual");
    expect(h).toContain("Decidido");
    expect(botao(h, "Aprovar marcados")).toContain('value="aprovar"');
    expect(botao(h, "Recusar marcados")).toContain('value="recusar"');
    expect(h).toContain("Aprovar todos os que podem ser aprovados em lote (1)");
    expect(h).toContain("Marcar todos");
  });
  it("sem item pendente de decisão, a barra de lote não aparece; os botões individuais continuam", () => {
    const h = html(session({ status: "revisado", proposal: proposal([item({ bulk: { ok: false, decided: true } })], { decided: 1, allDecided: true }) }));
    expect(h).not.toContain("bulk-form");
    expect(botao(h, "Aprovar")).toContain('value="aprovar"');
  });
  it("a confirmação reforçada continua individual: o lote não traz caixa de confirmar", () => {
    const h = html(session({ status: "proposto", proposal: proposal([item({ confirmation: "reforcada", bulk: { ok: false, decided: false, why: "x" } })]) }));
    const barra = h.slice(h.indexOf('id="bulk-form"'), h.indexOf("</form>", h.indexOf('id="bulk-form"')));
    expect(barra).not.toContain('name="confirm"');
    expect(h).toContain('name="confirm"'); // continua no formulário do próprio item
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
