// "Fechar" no sentido de fechar negócio ("quem fecha um período maior", "se eu fechar o plano hoje") não é pergunta de horário.
// Antes, todo "fecha..." virava horário de funcionamento (achado no teste pelo celular de 06/12/2026). Só vale horário com palavra de tempo junto.
import { describe, expect, it } from "vitest";
import { decideReply, type Knowledge, type ReplySettings } from "@/lib/reply";

const settings: ReplySettings = { mode: "cerebro_primeiro", menu: true, options: [], greeting: null, aiAvailable: true };
const k: Knowledge = { company: "Academia Exemplo", assistant: "Naya", topics: {}, faqs: [], offerings: [], bookingUrl: null, hoursText: "Segunda a sábado, 9h às 19h · Domingo, 8h às 14h" };
const HOURS = "Segunda a sábado, 9h às 19h";

describe("'fechar' negócio, 'como funciona' e 'abrir exceção' não são horário", () => {
  it.each([
    "Estou pensando em vir toda semana durante 3 meses. Vocês fazem alguma condição especial pra quem fecha um período maior?",
    "Se eu fechar o plano hoje ganho alguma coisa?",
    "Quero fechar com vocês, como faço?",
    "Fechando o anual tem brinde?",
    "Como funciona o plano anual?",
    "Como funciona a avaliação?",
    "Me conta como funciona o primeiro treino aí",
    "Vocês abrem exceção pra estudante?",
    "Quando eu fechar o plano, posso congelar?",
  ])("%s", (q) => {
    expect(decideReply(q, [], k, settings).text ?? "").not.toContain(HOURS);
  });
});

describe("'fecha' de horário continua respondendo o horário", () => {
  it.each([
    "Que horas vocês fecham?",
    "Até que horas fecha?",
    "Vocês fecham às 22h?",
    "Fecha no domingo?",
    "Fecha cedo no sábado?",
    "Está fechado hoje?",
    "Quando fecha?",
    "Que horas abre?",
    "Abre no feriado?",
    "Vocês abrem às 6h?",
    "Funciona no domingo?",
    "Até que horas funciona?",
    "Estão abertos agora?",
    "Qual o horário de funcionamento?",
  ])("%s", (q) => {
    expect(decideReply(q, [], k, settings).text ?? "").toContain(HOURS);
  });
});
