// Aprender com a IA (sem depender do servidor, para poder testar): o que vale virar sugestão em "Ensine a Naya".
import { clean, type Knowledge, matchFaq } from "@/lib/reply";

// A IA disse que vai confirmar com a equipe = ela não sabia (vira "sem resposta", não sugestão).
const DIDNT_KNOW = /\b(confirmar com a equipe|verificar com a equipe|confirm with (the|our) team|check with (the|our) team|confirmar con el equipo|consultar con el equipo)\b/;
export const aiDidntKnow = (answer: string) => DIDNT_KNOW.test(clean(answer).replace(/\s+/g, " ")) || DIDNT_KNOW.test(answer.toLowerCase());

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
