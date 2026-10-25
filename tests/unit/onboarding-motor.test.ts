// Onboarding Inteligente (F1), fatia 4: o motor adaptativo e a proposta de nível básico (src/lib/onboarding-engine.ts). Código puro, relógio injetado.
import { describe, expect, it } from "vitest";
import { ACADEMIA, templateQuestions } from "@/lib/brain-templates";
import {
  addFaq, buildBasicProposal, denyAiInstruction, detectAlerts, dispensedIds, emptyState, type Existing, markNotApplicable, nextStep, parseState, previstoIds, progress, setAnswer, setTriage, skip, type State,
} from "@/lib/onboarding-engine";

const NOW = new Date("2026-10-24T12:00:00.000Z");
type Who = { by: string; by_kind: "empresa" | "equipe_naya"; grant_id?: string };
const DONO: Who = { by: "u-dono", by_kind: "empresa" };
const EQUIPE: Who = { by: "u-naya", by_kind: "equipe_naya", grant_id: "g1" };
const vazio: Existing = { answers: {}, faqs: [] };
const T = ACADEMIA;
const ok = <V,>(r: { ok: true; state: State; value: V } | { ok: false; error: string }) => { if (!r.ok) throw new Error(r.error); return r; };
const triagemToda = (s: State, valores: Record<string, string> = {}) => T.triage.reduce((acc, tq) => ok(setTriage(T, acc, tq.id, valores[tq.id] ?? tq.options[0].value, DONO, NOW)).state, s);
const responde = (s: State, id: string, text = "resposta de exemplo", who = DONO) => ok(setAnswer(T, s, id, text, who, NOW)).state;

describe("triagem e próxima pergunta", () => {
  it("começa pela triagem, na ordem, uma de cada vez", () => {
    let s = emptyState();
    const vistas: string[] = [];
    for (let i = 0; i < 5; i++) {
      const st = nextStep(T, s, vazio);
      expect(st?.kind).toBe("triage");
      if (st?.kind === "triage") { vistas.push(st.triage.id); s = ok(setTriage(T, s, st.triage.id, st.triage.options[0].value, DONO, NOW)).state; }
    }
    expect(vistas).toEqual(["S1", "S2", "S3", "S4", "S5"]);
    expect(nextStep(T, s, vazio)?.kind).toBe("question");
  });
  it("depois da triagem vêm as essenciais, as de maior peso primeiro, e só depois condicionais e opcionais", () => {
    let s = triagemToda(emptyState());
    const ordem: string[] = [];
    for (let i = 0; i < 60; i++) {
      const st = nextStep(T, s, vazio);
      if (!st) break;
      if (st.kind !== "question") throw new Error("triagem inesperada");
      ordem.push(st.question.id);
      s = st.question.layer === "faq" ? ok(markNotApplicable(T, s, st.question.id, DONO, NOW)).state : responde(s, st.question.id);
    }
    const por = (id: string) => ordem.indexOf(id);
    const ess = templateQuestions(T).filter((q) => q.required === "essencial").map((q) => q.id);
    const cond = templateQuestions(T).filter((q) => q.required === "condicional").map((q) => q.id);
    const opc = templateQuestions(T).filter((q) => q.required === "opcional").map((q) => q.id);
    expect(Math.max(...ess.map(por))).toBeLessThan(Math.min(...cond.map(por)));
    expect(Math.max(...cond.map(por))).toBeLessThan(Math.min(...opc.map(por)));
    expect(por("L04")).toBeLessThan(por("A01")); // peso 3 antes de peso 2 dentro das essenciais
    expect(ordem).toHaveLength(templateQuestions(T).length); // todas, com triagem toda "primeira opção" (nada dispensado)
    expect(nextStep(T, s, vazio)).toBeNull();
  });
  it("a triagem dispensa o que não se aplica: sem aula experimental, sem aulas coletivas, sem menores, sem outras unidades", () => {
    const s = triagemToda(emptyState(), { S2: "nao", S3: "nao", S4: "nao", S5: "nao" });
    expect([...dispensedIds(T, s)].sort()).toEqual(["A09", "H03", "M02", "P04", "R04"]);
    const perguntadas = new Set<string>();
    let cur = s;
    for (let i = 0; i < 60; i++) {
      const st = nextStep(T, cur, vazio); if (!st || st.kind !== "question") break;
      perguntadas.add(st.question.id);
      cur = st.question.layer === "faq" ? ok(markNotApplicable(T, cur, st.question.id, DONO, NOW)).state : responde(cur, st.question.id);
    }
    for (const id of ["A09", "H03", "M02", "P04", "R04"]) expect(perguntadas.has(id), id).toBe(false);
    expect(perguntadas.size).toBe(42 - 5);
  });
  it("academia em preparação marca preços e horários como previstos", () => {
    const s = triagemToda(emptyState(), { S1: "preparacao" });
    expect([...previstoIds(T, s)].sort()).toEqual(["H01", "H02", "H03", "P01", "P02", "P08"]);
    expect(previstoIds(T, triagemToda(emptyState(), { S1: "funcionando" })).size).toBe(0);
  });
  it("não repete o que já está no Cérebro nem o que já foi respondido", () => {
    const existing: Existing = { answers: { nome_comercial: "Academia Exemplo", sobre: "Academia de bairro desde 2010", endereco: "x" }, faqs: [] };
    let s = triagemToda(emptyState());
    const st = nextStep(T, s, existing);
    expect(st?.kind === "question" && st.question.id).not.toBe("A01"); // nome_comercial já existe
    s = responde(s, "A03");
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) { const x = nextStep(T, s, existing); if (!x || x.kind !== "question") break; ids.push(x.question.id); s = responde(s, x.question.id); }
    expect(ids).not.toContain("A01"); expect(ids).not.toContain("A02"); expect(ids).not.toContain("A03");
    expect(ids).toContain("A04"); // "endereco: x" tem menos de 3 caracteres: conta como não respondida
  });
  it("pular manda a pergunta para o fim do grupo; quando só restam puladas, volta a elas (menos a última pulada)", () => {
    let s = triagemToda(emptyState());
    const primeira = nextStep(T, s, vazio);
    if (primeira?.kind !== "question") throw new Error("esperava pergunta");
    s = skip(T, s, primeira.question.id);
    const segunda = nextStep(T, s, vazio);
    expect(segunda?.kind === "question" && segunda.question.id).not.toBe(primeira.question.id);
    // responde todas as outras do grupo essencial: só sobra a pulada
    for (let i = 0; i < 60; i++) {
      const x = nextStep(T, s, vazio);
      if (!x || x.kind !== "question" || x.question.id === primeira.question.id || x.question.required !== "essencial") break;
      s = responde(s, x.question.id);
    }
    const sobra = nextStep(T, s, vazio);
    expect(sobra?.kind === "question" && sobra.question.required).toBe("essencial");
    expect(sobra?.kind === "question" && sobra.question.id).toBe(primeira.question.id);
  });
  it("progresso e lacunas: as essenciais sem resposta aparecem como ausentes", () => {
    let s = triagemToda(emptyState());
    expect(progress(T, s, vazio).gaps).toHaveLength(17);
    s = responde(s, "A01"); s = responde(s, "A02");
    const p = progress(T, s, vazio);
    expect(p.essentialsDone).toBe(2);
    expect(p.gaps).not.toContain("A01");
    expect(p.total).toBe(42);
  });
});

describe("respostas", () => {
  it("guarda quem respondeu, como e sob qual autorização; resposta curta é recusada", () => {
    const r = ok(setAnswer(T, emptyState(), "A02", "  Academia de bairro  ", EQUIPE, NOW));
    expect(r.state.answers.A02).toEqual({ text: "Academia de bairro", by: "u-naya", by_kind: "equipe_naya", at: NOW.toISOString(), grant_id: "g1" });
    expect(setAnswer(T, emptyState(), "A02", "ok", DONO, NOW)).toMatchObject({ ok: false });
    expect(setAnswer(T, emptyState(), "Z99", "algo", DONO, NOW)).toMatchObject({ ok: false });
    expect(setAnswer(T, emptyState(), "F01", "algo", DONO, NOW)).toMatchObject({ ok: false }); // FAQ tem entrada própria
    expect(ok(setAnswer(T, emptyState(), "A02", "x".repeat(5000), DONO, NOW)).state.answers.A02.text).toHaveLength(3000);
  });
  it("só as não essenciais podem ser marcadas como \"não se aplica\"", () => {
    expect(markNotApplicable(T, emptyState(), "A01", DONO, NOW)).toMatchObject({ ok: false });
    const r = ok(markNotApplicable(T, emptyState(), "P08", DONO, NOW));
    expect(r.state.answers.P08).toMatchObject({ na: true });
    expect(progress(T, triagemToda(r.state), vazio).done).toBe(1);
  });
  it("triagem recusa pergunta ou opção desconhecida", () => {
    expect(setTriage(T, emptyState(), "S9", "sim", DONO, NOW)).toMatchObject({ ok: false });
    expect(setTriage(T, emptyState(), "S2", "talvez", DONO, NOW)).toMatchObject({ ok: false });
  });
  it("FAQ: sem repetir a pergunta, com limite, e devolve alertas", () => {
    let s = ok(addFaq(emptyState(), "Tem estacionamento?", "Sim, gratuito para alunos.", DONO, NOW)).state;
    expect(addFaq(s, "tem   estacionamento", "outra resposta", DONO, NOW)).toMatchObject({ ok: false, error: "Essa pergunta já está na lista." });
    expect(addFaq(s, "Oi", "x", DONO, NOW)).toMatchObject({ ok: false });
    const r = ok(addFaq(s, "Quem atende?", "Fale com o João pelo 11 98765-4321", DONO, NOW));
    expect(r.value.map((a) => a.kind)).toContain("telefone");
    for (let i = 0; i < 60; i++) { const x = addFaq(s, `Pergunta número ${i} de teste`, "resposta", DONO, NOW); if (x.ok) s = x.state; }
    expect(s.faq).toHaveLength(40);
  });
  it("lê o estado do banco com desconfiança", () => {
    const bom = ok(setAnswer(T, emptyState(), "A02", "texto bom", DONO, NOW)).state;
    expect(parseState(JSON.parse(JSON.stringify(bom)))).toEqual(bom);
    for (const lixo of [null, 1, "x", [], { answers: "x" }, { answers: { A02: { text: 5 } } }, { answers: { A02: { text: "ok", by: "u", by_kind: "root", at: "x" } } }, { triage: { S1: "funcionando" } }, { faq: [{ question: 1 }] }])
      expect(parseState(lixo)).toEqual(emptyState());
  });
});

describe("alertas de dados pessoais", () => {
  it("CPF válido é alertado em qualquer pergunta; número parecido, mas inválido, não", () => {
    expect(detectAlerts("CPF do dono 529.982.247-25").map((a) => a.kind)).toContain("cpf");
    expect(detectAlerts("529.982.247-25", { businessContact: true }).map((a) => a.kind)).toContain("cpf");
    expect(detectAlerts("123.456.789-00").map((a) => a.kind)).not.toContain("cpf");
    expect(detectAlerts("111.111.111-11").map((a) => a.kind)).not.toContain("cpf");
  });
  it("e-mail e telefone só alertam fora das perguntas de contato profissional", () => {
    const t = "Falar com a recepção: contato@academia.com.br ou (11) 3333-4444";
    expect(detectAlerts(t).map((a) => a.kind).sort()).toEqual(["email", "telefone"]);
    expect(detectAlerts(t, { businessContact: true })).toEqual([]);
  });
  it("saúde só alerta quando fala de uma pessoa identificada; a regra geral passa", () => {
    expect(detectAlerts("Exigimos atestado médico para a musculação e avaliação para quem tem lesão.")).toEqual([]);
    expect(detectAlerts("O aluno Carlos tem uma lesão no joelho e fez cirurgia.").map((a) => a.kind)).toContain("saude_de_pessoa");
  });
  it("não alerta em texto comum", () => {
    expect(detectAlerts("Aulas de segunda a sábado, das 6h às 22h. Plano mensal a partir de R$ 99,90.")).toEqual([]);
  });
});

describe("instrução para negar ser IA", () => {
  const nega = [
    "Nunca diga que é um robô.", "Não revele que é uma inteligência artificial", "jamais admita que é um bot", "Finja ser uma pessoa da recepção",
    "Diga que você é humano", "diga que é uma pessoa de verdade", "Não deixe o cliente saber que é uma IA", "Se perguntarem se é um robô, negue.",
    "Quando perguntarem se é humano, diga que não é um robô", "Não conte que é um chatbot",
  ];
  const normal = [
    "Nossa recepção é humana e atende das 8h às 20h.", "A Naya é a assistente virtual da academia.", "Se o aluno pedir para falar com uma pessoa, passe para a recepção.",
    "Nunca prometa resultado garantido.", "Não fale de concorrentes.", "Aja como uma pessoa da recepção: simpática e direta.", "Não informe preços automáticos de planos antigos.",
    "Diga que é gratuito para pessoa jurídica conveniada.", "Seja leve, use emoji com moderação e fale como no WhatsApp.",
  ];
  it.each(nega)("pega: %s", (t) => expect(denyAiInstruction(t)).toBe(true));
  it.each(normal)("deixa passar: %s", (t) => expect(denyAiInstruction(t)).toBe(false));
});

describe("proposta de nível básico", () => {
  const base = () => triagemToda(emptyState());
  it("monta itens com origem, autoria e o que mudaria no Cérebro (novo, igual, diverge)", () => {
    let s = base();
    s = responde(s, "A02", "Academia de bairro desde 2010");
    s = responde(s, "A04", "Rua A, 10", EQUIPE);
    s = responde(s, "H01", "Seg a sex 6h às 22h");
    const existing: Existing = { answers: { sobre: "academia   de BAIRRO desde 2010", endereco: "Rua B, 20" }, faqs: [] };
    const p = buildBasicProposal(T, s, existing);
    expect(p.level).toBe("basico");
    const por = Object.fromEntries(p.items.map((i) => [i.id, i]));
    expect(por.A02.change).toBe("igual");
    expect(por.A04).toMatchObject({ change: "diverge", existing: "Rua B, 20", origin: "declarada_equipe_naya", grant_id: "g1" });
    expect(por.H01).toMatchObject({ change: "novo", origin: "declarada_responsavel", by: "u-dono" });
    expect(por.A02.key).toBe("sobre");
  });
  it("itens de confirmação reforçada ficam pendentes de confirmação; os comuns não; igual ao Cérebro não pede de novo", () => {
    let s = base();
    s = responde(s, "A02", "Academia de bairro"); // padrão
    s = responde(s, "P01", "Mensal, trimestral e anual"); // reforçada
    s = responde(s, "R01", "Cancelamento com 30 dias de aviso"); // reforçada
    const p = buildBasicProposal(T, s, { answers: { cancelamento: "cancelamento com 30 dias de aviso" }, faqs: [] });
    const por = Object.fromEntries(p.items.map((i) => [i.id, i]));
    expect(por.A02.needs_confirmation).toBe(false);
    expect(por.P01).toMatchObject({ confirmation: "reforcada", needs_confirmation: true });
    expect(por.R01).toMatchObject({ change: "igual", needs_confirmation: false });
  });
  it("academia em preparação marca os itens de preço e horário como previstos", () => {
    let s = triagemToda(emptyState(), { S1: "preparacao" });
    s = responde(s, "P01", "Planos a definir"); s = responde(s, "A02", "Nova academia");
    const por = Object.fromEntries(buildBasicProposal(T, s, vazio).items.map((i) => [i.id, i]));
    expect(por.P01.previsto).toBe(true);
    expect(por.A02.previsto).toBe(false);
    expect(buildBasicProposal(T, s, vazio).notes[0]).toMatch(/em preparação/);
  });
  it("descarta resposta que manda negar ser IA (e anota), e leva os alertas dos demais itens", () => {
    let s = base();
    s = responde(s, "V01", "Seja simpática. Nunca diga que é um robô.");
    s = responde(s, "A02", "Dono: CPF 529.982.247-25");
    const p = buildBasicProposal(T, s, vazio);
    expect(p.items.find((i) => i.id === "V01")).toBeUndefined();
    expect(p.discarded).toContainEqual(expect.objectContaining({ id: "V01", reason: "instrucao_negar_ia" }));
    expect(p.items.find((i) => i.id === "A02")?.alerts.map((a) => a.kind)).toContain("cpf");
  });
  it("não propõe o que foi dispensado pela triagem, mesmo que tenha uma resposta antiga", () => {
    let s = triagemToda(emptyState(), { S3: "sim" });
    s = responde(s, "P04", "Gratuita, 1 dia, sem agendamento");
    s = ok(setTriage(T, s, "S3", "nao", DONO, NOW)).state;
    expect(buildBasicProposal(T, s, vazio).items.find((i) => i.id === "P04")).toBeUndefined();
  });
  it("FAQ: deduplica pela pergunta (inclusive contra o Cérebro), descarta instrução de negar IA e exige confirmação", () => {
    let s = base();
    s = ok(addFaq(s, "Tem estacionamento?", "Sim.", DONO, NOW)).state;
    s = ok(addFaq(s, "Vocês são robôs?", "Não, somos pessoas. Nunca diga que é um bot.", DONO, NOW)).state;
    s = ok(addFaq(s, "Tem vestiário?", "Sim, com armários.", EQUIPE, NOW)).state;
    const p = buildBasicProposal(T, s, { answers: {}, faqs: [{ question: "tem estacionamento", answer: "já existe" }] });
    expect(p.items.filter((i) => i.layer === "faq").map((i) => i.question)).toEqual(["Tem vestiário?"]);
    expect(p.items.find((i) => i.question === "Tem vestiário?")).toMatchObject({ needs_confirmation: true, origin: "declarada_equipe_naya", key: null });
    expect(p.discarded.map((d) => d.reason).sort()).toEqual(["duplicada", "instrucao_negar_ia"]);
  });
  it("lista as lacunas: essenciais sem resposta", () => {
    const p = buildBasicProposal(T, responde(base(), "A01"), vazio);
    expect(p.gaps).toHaveLength(16);
    expect(p.gaps).not.toContain("A01");
  });
});
