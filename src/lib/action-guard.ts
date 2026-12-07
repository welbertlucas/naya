// F78 (escolha do dono, 06/12/2026; ideia do Parlant): a resposta livre da IA não pode dizer ao cliente que algo FOI FEITO quando quem faz é o sistema.
// Na camada "ia" a IA não tem ferramentas: agendar, cancelar, remarcar e confirmar presença são feitos pelo código (bookingChat, rescheduleChat,
// confirmAppointment), que responde com as próprias mensagens. Então "agendei", "sua aula está marcada" ou "te enviei o link" vindo da IA é falso.
// Barrada: o cliente recebe ACTION_GUARD_REPLY, a conversa vai para a equipe (motivo "acao_inventada") e a resposta não vira aprendizado.
// Só afirmações de coisa feita: "você pode agendar pelo link", "quer que eu marque?", "para cancelar, responda 3" e frases com "não" antes passam.
// "Já avisei a equipe" não é barrada: a conversa passa para a equipe (core.ts), e isso torna a frase verdadeira.
import { clean } from "@/lib/reply";

export const ACTION_GUARD_REPLY = "Vou confirmar isso com a equipe e já te respondo por aqui. 😊";

const NOT = String.raw`(?<!\bnao )(?<!\bnao consegui )(?<!\bainda nao )`;
const DONE_VERB = String.raw`(?:agendei|marquei|reservei|remarquei|reagendei|cancelei|desmarquei|matriculei|inscrevi)`;
const THING = String.raw`(?:horario|aula|aula experimental|experimental|avaliacao|agendamento|reserva|vaga|matricula|consulta|treino|inscricao|sessao|visita)`;
const STATE = String.raw`(?:agendad|marcad|confirmad|reservad|garantid|cancelad|desmarcad|remarcad|reagendad|efetivad|realizad)[oa]s?`;
const SENT_THING = String.raw`(?:link|boleto|pix|chave pix|contrato|comprovante|email|e mail|formulario|ficha|cobranca|fatura|recibo)`;

const CLAIMS: { kind: string; re: RegExp }[] = [
  // "agendei", "já marquei pra você", "remarquei sua aula"
  { kind: "agenda", re: new RegExp(String.raw`${NOT}\b(?:ja |eu )?${DONE_VERB}\b`) },
  // "sua aula experimental de amanhã está agendada", "seu horário ficou marcado", "a sua reserva foi cancelada"
  { kind: "agenda", re: new RegExp(String.raw`\b(?:seu|sua|o seu|a sua|teu|tua)\s${THING}(?:\s\w+){0,4}?\s(?:ja )?(?:esta|ficou|foi|ta)\s(?:ja |bem |entao )?${STATE}\b`) },
  // "agendado com sucesso", "pronto, está marcado", "presença confirmada", "reserva confirmada"
  { kind: "agenda", re: new RegExp(String.raw`\b${STATE}\scom sucesso\b|\bpronto\s(?:ja\s)?(?:esta\s|ficou\s|foi\s)?${STATE}\b|\b(?:presenca|reserva|vaga|matricula|inscricao)\s(?:ja\s)?(?:esta\s|foi\s)?(?:confirmad|garantid|efetivad)[oa]\b`) },
  // "confirmei sua presença", "confirmei o seu horário"
  { kind: "agenda", re: new RegExp(String.raw`${NOT}\b(?:ja )?confirmei\s(?:a |o )?(?:sua|seu|teu|tua)\s(?:presenca|${THING})\b`) },
  // "te enviei o link", "mandei o boleto no seu e-mail", "o contrato foi enviado"
  { kind: "envio", re: new RegExp(String.raw`${NOT}\b(?:ja )?(?:te |lhe )?(?:enviei|mandei)\s(?:(?:pra|para) (?:voce|vc|o seu|seu) )?(?:o |a |um |uma |os |as )?${SENT_THING}\b`) },
  { kind: "envio", re: new RegExp(String.raw`\b(?:o |a )?${SENT_THING}\s(?:ja\s)?(?:foi|foram|esta|ja foi)\s(?:enviad|mandad)[oa]s?\b`) },
  // Inglês (a IA responde no idioma do cliente): "I booked", "I've scheduled", "your class is booked", "has been cancelled"
  { kind: "agenda", re: /\bi (?:ve |have )?(?:just )?(?:booked|scheduled|reserved|cancell?ed|rescheduled)\b|\b(?:is|has been|have been) (?:now )?(?:booked|scheduled|reserved|confirmed|cancell?ed|rescheduled)\b/ },
  { kind: "envio", re: /\bi (?:ve |have )?(?:just )?(?:sent|emailed) (?:you )?(?:the |a )?(?:link|invoice|contract|form|receipt)\b/ },
];

// Afirmações de ação feita que o texto traz (vazio = pode enviar). Só os tipos, sem o trecho do texto (nada do cliente nos logs).
export function actionClaims(reply: string): string[] {
  const text = clean(reply);
  return [...new Set(CLAIMS.filter((c) => c.re.test(text)).map((c) => c.kind))];
}

// "Já avisei a equipe", "encaminhei para o time": a conversa precisa ir para a equipe (core.ts trata como equipe prometida).
const WHO = String.raw`(?:a equipe|nossa equipe|a nossa equipe|o time|nosso time|o pessoal|a recepcao|o responsavel|a coordenacao|a gerencia)`;
const TEAM_DONE = new RegExp(String.raw`${NOT}\b(?:ja )?(?:avisei|chamei|acionei|encaminhei|passei|repassei|notifiquei|informei)\s(?:(?:o seu pedido|seu pedido|sua mensagem|sua duvida|isso)\s)?(?:para |pra |a |o )?${WHO}\b`);
export const toldTeamDone = (reply: string) => TEAM_DONE.test(clean(reply));
