// Cérebro da IA (como no Motriz): o questionário guiado e a busca nos trechos do conhecimento.
// A nota de quanto a IA conhece a empresa é calculada no banco (função brain_maturity).

export type Layer = "identity" | "voice" | "operations" | "policy" | "limit";
export type Question = { key: string; layer: Layer; label: string; hint: string; weight?: number };
export type Section = { key: string; title: string; intro: string; questions: Question[] };

export const SECTIONS: Section[] = [
  {
    key: "empresa",
    title: "A empresa",
    intro: "O básico que qualquer atendente precisa saber no primeiro dia.",
    questions: [
      { key: "sobre", layer: "identity", label: "O que a empresa faz?", hint: "Em poucas frases: o que atende, desde quando, para quem.", weight: 2 },
      { key: "diferenciais", layer: "identity", label: "Por que escolher vocês?", hint: "Diferenciais reais: equipe, estrutura, método, garantia, prêmios." },
      { key: "publico", layer: "identity", label: "Quem são os clientes?", hint: "Idade, perfil, de onde costumam chegar (Instagram, indicação...)." },
      { key: "endereco", layer: "operations", label: "Onde fica e como chegar?", hint: "Endereço completo, pontos de referência, estacionamento, transporte." },
      { key: "horarios", layer: "operations", label: "Horário de funcionamento", hint: "Dias e horários, feriados, plantões.", weight: 2 },
      { key: "contatos", layer: "operations", label: "Contatos e redes", hint: "Telefone, WhatsApp, site, Instagram." },
    ],
  },
  {
    key: "voz",
    title: "Jeito de falar",
    intro: "Como a IA deve soar para parecer da casa, e não um robô.",
    questions: [
      { key: "nome_ia", layer: "voice", label: "Como a IA se apresenta?", hint: "O nome da atendente virtual (ex.: Naya) ou “equipe da empresa”." },
      { key: "tom", layer: "voice", label: "Tom de voz", hint: "Formal ou leve? Usa emoji? Trata por você ou senhor(a)? Frases curtas?", weight: 2 },
      { key: "evitar", layer: "voice", label: "Palavras e promessas proibidas", hint: "O que nunca escrever (ex.: “garantido”, gírias, falar de concorrentes)." },
    ],
  },
  {
    key: "agendamento",
    title: "Agendamento e pagamento",
    intro: "As regras para a IA agendar sem precisar perguntar para a equipe.",
    questions: [
      { key: "como_agendar", layer: "operations", label: "Como funciona o agendamento?", hint: "Antecedência mínima, se precisa de avaliação antes, o que levar.", weight: 2 },
      { key: "pagamento", layer: "operations", label: "Formas de pagamento", hint: "Pix, cartão, parcelamento, sinal para garantir o horário.", weight: 2 },
      { key: "convenios", layer: "operations", label: "Planos, convênios ou parcerias", hint: "Quais aceita e para quais serviços (ou “não aceitamos”)." },
      { key: "promocoes", layer: "operations", label: "Promoções em vigor", hint: "O que está valendo agora e até quando. Deixe em branco se não houver." },
    ],
  },
  {
    key: "politicas",
    title: "Políticas",
    intro: "Regras que evitam atrito e retrabalho.",
    questions: [
      { key: "cancelamento", layer: "policy", label: "Cancelamento e remarcação", hint: "Até quando pode, se tem custo, o que acontece com o sinal.", weight: 2 },
      { key: "atraso", layer: "policy", label: "Atrasos e faltas", hint: "Tolerância, o que acontece depois." },
      { key: "garantia", layer: "policy", label: "Trocas, reembolso ou garantia", hint: "Se houver: prazos e condições." },
      { key: "preparo", layer: "policy", label: "Antes e depois do serviço", hint: "Preparo, cuidados, recomendações." },
    ],
  },
  {
    key: "limites",
    title: "Limites da IA",
    intro: "O que a IA não faz e quando chama uma pessoa. É o que dá segurança.",
    questions: [
      { key: "nunca", layer: "limit", label: "O que a IA nunca deve fazer ou dizer", hint: "Ex.: dar diagnóstico, prometer resultado, passar preço fora da tabela.", weight: 3 },
      { key: "transferir", layer: "limit", label: "Quando passar para uma pessoa", hint: "Reclamação, pedido de desconto, assunto delicado, pedido do cliente.", weight: 3 },
      { key: "urgencias", layer: "limit", label: "Urgências", hint: "O que orientar em uma situação urgente e quem avisar." },
    ],
  },
];

export const QUESTIONS = SECTIONS.flatMap((s) => s.questions.map((q) => ({ ...q, section: s.key })));

// Busca simples por palavras (sem IA): encontra os trechos do conhecimento que mais combinam com a pergunta.
// Ignora palavras genéricas e aceita palavras da mesma família ("cancelar" acha "cancelamento").
const STOP = new Set(("a o e é de da do das dos em no na nos nas um uma uns umas para por com sem que qual quais como quando onde se eu voce você vocês "
  + "tem têm ter ser sao são os as ao à às mais muito pra pro meu minha meus minhas seu sua seus suas já não sim isso esse essa este esta "
  + "posso pode podem quero queria gostaria preciso vou vai amanha amanhã hoje ola olá oi bom boa dia tarde noite favor obrigado obrigada "
  + "sobre tudo algum alguma aqui ai aí lá la ta tá está estou fazer faz").split(" ").map((w) => w.normalize("NFD").replace(/[̀-ͯ]/g, "")));
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ");
const words = (s: string) => [...new Set(norm(s).split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)))];
const stem = (w: string) => (w.length > 6 ? w.slice(0, 6) : w.length > 4 ? w.slice(0, w.length - 1) : w);

export function searchKnowledge(chunks: { title: string; text: string }[], query: string, limit = 3) {
  const q = words(query);
  if (!q.length) return [];
  return chunks
    .map((c) => {
      const title = words(c.title);
      const body = words(c.text);
      const score = q.reduce((sum, w) => {
        const exact = body.includes(w) || title.includes(w);
        const family = !exact && [...body, ...title].some((b) => b.startsWith(stem(w)) || w.startsWith(stem(b)));
        const inTitle = title.some((t) => t === w || t.startsWith(stem(w)));
        return sum + (exact ? 1 : family ? 0.7 : 0) + (inTitle ? 0.5 : 0);
      }, 0);
      return { ...c, score };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
