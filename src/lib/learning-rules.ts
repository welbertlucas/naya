// Aprender com a IA (sem depender do servidor, para poder testar): o que vale virar sugestão em "Ensine a Naya".
import { clean, type Knowledge, matchFaq } from "@/lib/reply";

// A IA disse que vai confirmar com a equipe = ela não sabia: vira "sem resposta" (nunca sugestão) e a conversa vai para a equipe.
// A IA é orientada a usar AI_DIDNT_KNOW_REPLY, mas escreve variações ("vou confirmar com eles", achado em 06/12/2026): todas contam.
const WHO = String.raw`(?:a equipe|nossa equipe|a nossa equipe|o time|nosso time|eles|elas|o pessoal|a gente|a recepcao|o responsavel|a coordenacao|a gerencia)`;
const DIDNT_KNOW = new RegExp(String.raw`\b((?:confirmar|verificar|checar|consultar|confirmo|verifico|checo|consulto|ver isso) (?:isso |essa informacao |esse valor |essa questao )?com ${WHO}|vou (?:confirmar|verificar|checar|consultar) (?:isso|essa informacao|e (?:ja )?te (?:respondo|retorno|aviso))|(?:ja |logo )?te (?:respondo|retorno) (?:em breve|logo|assim que)|(?:confirm|check) with (?:the|our) team|get back to you|confirmar con el equipo|consultar con el equipo|te (?:respondo|confirmo) (?:pronto|en breve))\b`);
export const aiDidntKnow = (answer: string) => DIDNT_KNOW.test(clean(answer).replace(/\s+/g, " ")) || DIDNT_KNOW.test(answer.toLowerCase());
// A IA disse que a equipe vai cuidar do assunto (ex.: pedido de horário com a agenda desligada): a conversa vai para a equipe, sem virar "sem resposta".
const PROMISED_TEAM = new RegExp(String.raw`\b((?:vou |ja )?(?:avisar|chamar|acionar|passar para|passar pra|encaminhar para|encaminhar pra) ${WHO}|${WHO} (?:vai |ja vai )?(?:entra|entrar|entrara) em contato|${WHO} (?:vai )?combina\w*|(?:let|notify|tell) (?:the|our) team|avisar al equipo|el equipo (?:te )?contactara)\b`);
export const aiPromisedTeam = (answer: string) => PROMISED_TEAM.test(clean(answer).replace(/\s+/g, " "));

export type LearnDecision = "sugestao" | "sem_resposta" | "ignorar";
export function learnDecision(question: string, answer: string, faqs: Knowledge["faqs"], openQuestions: string[]): LearnDecision {
  const q = clean(question);
  if (q.length < 8 || q.split(" ").length < 2) return "ignorar"; // "oi", "ok", "3"
  if (openQuestions.some((o) => clean(o) === q)) return "ignorar"; // já está esperando o dono
  if (matchFaq(question, faqs)) return "ignorar"; // o Cérebro já sabe
  if (!answer.trim()) return "ignorar";
  return aiDidntKnow(answer) ? "sem_resposta" : "sugestao";
}

// Pergunta de verdade (e não "ok", "obrigada", "3"): tem "?" ou começa como pergunta.
const ASKS = /^(qual|quais|quanto|quantos|quantas|quando|onde|como|porque|por que|pq|voces|vcs|voce|vc|tem|teria|aceita\w*|faz|fazem|posso|pode|podem|da pra|consigo|e possivel|atende\w*|abre\w*|funciona\w*)\b/;
export const looksLikeQuestion = (text: string) => {
  const t = clean(text);
  return t.split(" ").length >= 3 && (text.includes("?") || ASKS.test(t));
};
export const sameQuestion = (a: string, b: string) => clean(a) === clean(b);
