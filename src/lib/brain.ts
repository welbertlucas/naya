// Questionário do Cérebro (adaptado do Motriz). As chaves com peso entram na nota de maturidade (função brain_maturity).

export type Question = { key: string; layer: "identity" | "voice" | "operations" | "policy" | "limit"; label: string; hint: string };
export type Section = { title: string; intro: string; questions: Question[] };

export const SECTIONS: Section[] = [
  {
    title: "A empresa",
    intro: "O básico que qualquer atendente precisa saber no primeiro dia.",
    questions: [
      { key: "sobre", layer: "identity", label: "O que a empresa faz?", hint: "Em poucas frases: o que vende ou atende, desde quando, para quem." },
      { key: "diferenciais", layer: "identity", label: "Por que escolher vocês?", hint: "Diferenciais reais: equipe, estrutura, método, garantia." },
      { key: "publico", layer: "identity", label: "Quem são os clientes?", hint: "Perfil e de onde costumam chegar." },
    ],
  },
  {
    title: "Funcionamento",
    intro: "Onde, quando e como pagar.",
    questions: [
      { key: "endereco", layer: "operations", label: "Onde fica e como chegar?", hint: "Endereço, referências, estacionamento, transporte." },
      { key: "horarios", layer: "operations", label: "Horário de funcionamento", hint: "Dias e horários, feriados." },
      { key: "pagamento", layer: "operations", label: "Formas de pagamento", hint: "Pix, cartão, parcelamento, sinal." },
    ],
  },
  {
    title: "Jeito de falar",
    intro: "Para a IA soar como alguém da casa, e não como um robô.",
    questions: [
      { key: "nome_ia", layer: "voice", label: "Como a IA se apresenta?", hint: "O nome da atendente virtual." },
      { key: "tom", layer: "voice", label: "Tom de voz", hint: "Formal ou leve? Usa emoji? Frases curtas?" },
    ],
  },
  {
    title: "Regras e limites",
    intro: "O que vale para todo mundo e o que a IA nunca pode fazer.",
    questions: [
      { key: "cancelamento", layer: "policy", label: "Política de cancelamento", hint: "Com quanta antecedência, o que acontece com o sinal." },
      { key: "limites", layer: "limit", label: "O que a IA nunca deve prometer?", hint: "Resultados, diagnósticos, descontos. Quando chamar um humano." },
    ],
  },
];
