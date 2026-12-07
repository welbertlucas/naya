// F78: a IA não pode dizer que agendou, cancelou, confirmou ou enviou algo (na camada da IA quem faz é o código). Sem IA real.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTION_GUARD_REPLY, actionClaims, toldTeamDone } from "@/lib/action-guard";
import { handoffSummary } from "@/lib/core-rules";

describe("actionClaims: barra afirmação de coisa feita", () => {
  it.each([
    "Pronto! Agendei sua aula experimental para amanhã às 7h.",
    "Já marquei pra você, tá? 😊",
    "Remarquei sua avaliação para sexta.",
    "Cancelei o seu horário de quinta.",
    "Sua aula experimental de amanhã está agendada!",
    "Seu horário ficou marcado para as 18h.",
    "A sua reserva foi cancelada.",
    "Agendado com sucesso! Te espero lá.",
    "Pronto, está marcado.",
    "Presença confirmada! Até amanhã.",
    "Confirmei sua presença na aula das 7h.",
    "Te enviei o link de pagamento.",
    "Mandei o boleto para o seu e-mail.",
    "O contrato foi enviado para você.",
    "Fiz isso: matriculei você no plano anual.",
    "Great! I've booked your trial class for tomorrow.",
    "Your class has been cancelled.",
  ])("barra: %s", (t) => expect(actionClaims(t).length).toBeGreaterThan(0));

  it("diz o tipo (agenda ou envio), sem o texto", () => {
    expect(actionClaims("Agendei para amanhã.")).toEqual(["agenda"]);
    expect(actionClaims("Te mandei o link.")).toEqual(["envio"]);
  });
});

describe("actionClaims: deixa passar o que não é coisa feita", () => {
  it.each([
    "Você pode agendar sua aula experimental pelo link da agenda.",
    "Quer que eu marque um horário para você?",
    "Para cancelar, é só responder 3.",
    "Não consegui agendar agora, mas a equipe te ajuda.",
    "Ainda não agendei nada, me diz o melhor horário?",
    "Não marquei nenhum horário ainda.",
    "A aula experimental é gratuita e precisa ser agendada com antecedência.",
    "Depois de agendada, a aula pode ser remarcada uma vez.",
    "O plano anual tem fidelidade de 12 meses.",
    "Assim que sua presença for confirmada, te aviso.",
    "Posso te enviar o link da agenda?",
    "Vou confirmar com a equipe e já te respondo por aqui.",
    "Temos aula de spinning às 7h e às 18h.",
    "You can book your class through the link.",
  ])("passa: %s", (t) => expect(actionClaims(t)).toEqual([]));
});

describe("toldTeamDone: 'já avisei a equipe' manda a conversa para a equipe", () => {
  it.each(["Já avisei a equipe, eles te chamam.", "Encaminhei seu pedido para o time.", "Passei para a recepção."])("%s", (t) => expect(toldTeamDone(t)).toBe(true));
  it.each(["Não avisei a equipe ainda.", "A equipe atende das 6h às 22h."])("não: %s", (t) => expect(toldTeamDone(t)).toBe(false));
});

describe("núcleo e passagem", () => {
  it("mensagem segura e resumo próprio para a equipe", () => {
    expect(ACTION_GUARD_REPLY).toBe("Vou confirmar isso com a equipe e já te respondo por aqui. 😊");
    expect(handoffSummary("acao_inventada", ["Marca pra mim amanhã 7h"])).toMatch(/^A IA ia dizer ao cliente que algo foi feito .*Últimas mensagens: “Marca pra mim amanhã 7h”$/);
  });
  it("core.ts: depois da trava de preço, troca a resposta, passa para a equipe com o motivo e não aprende", () => {
    const core = readFileSync(join(process.cwd(), "src/lib/core.ts"), "utf8");
    const block = core.slice(core.indexOf("const claims = res.ok && res.text ? actionClaims(res.text) : [];"), core.indexOf("} else if (res.ok && res.text && aiDidntKnow(res.text))"));
    expect(block).toMatch(/if \(check && !check\.ok\)[\s\S]*\} else if \(claims\.length\) \{[\s\S]*text = ACTION_GUARD_REPLY; layer = "equipe"; handoff = true;/);
    expect(block).not.toMatch(/learnFromAi/);
    expect(core).toMatch(/priceProblems \? "valor_fora" : actionClaimed \? "acao_inventada"/);
    expect(core).toMatch(/aiPromisedTeam\(res\.text\) \|\| toldTeamDone\(res\.text\)/);
  });
});
