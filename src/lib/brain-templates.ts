// Onboarding Inteligente (F1): modelos de perguntas por segmento. O questionário atual (`SECTIONS`, src/lib/brain.ts) é o conjunto único de 20 perguntas e continua
// valendo para todas as empresas; aqui ficam as perguntas ADICIONAIS e adaptadas de um segmento (primeiro, academia). Desenho: docs/DESENHO_ONBOARDING_INTELIGENTE.md;
// matriz com os 10 campos de cada pergunta: docs/ONBOARDING_MODELO_ACADEMIA_PERGUNTAS.md (um teste confere que os dois batem).
//
// Este módulo é só dado: não grava nada, não chama IA e não muda a maturidade do Cérebro (D4). A única leitura dele no app é `knowledgeChunks`, que passa a usar também
// as respostas das chaves novas (sem isso a Naya ignoraria uma resposta cuja chave não está em `SECTIONS`).
import type { Layer } from "@/lib/brain";

export type TemplateLayer = Layer | "faq";
export type Necessity = "essencial" | "condicional" | "opcional";
export type Confirmation = "padrao" | "reforcada"; // reforçada: dono (ou quem recebeu o escopo dele) confirma; sem isso o item fica pendente
export type Kind = "reutilizada" | "adaptada" | "nova";

export type TemplateQuestion = {
  id: string; // A01...L06: o mesmo da matriz
  key: string | null; // chave em brain_items; nula para FAQ (sem unicidade)
  layer: TemplateLayer;
  label: string;
  hint: string;
  weight?: number;
  required: Necessity;
  confirmation: Confirmation;
  kind: Kind;
};
export type TemplateSection = { key: string; title: string; intro: string; questions: TemplateQuestion[] };
// Triagem: poucas perguntas de entrada, de resposta curta, que ramificam o resto. "dispenses": ids de perguntas que NÃO precisam ser feitas para aquela resposta;
// "previsto": ids cuja resposta é uma previsão (academia ainda em preparação), para a Naya não afirmar como fato.
export type TriageQuestion = { id: string; label: string; options: { value: string; label: string }[]; dispenses?: Record<string, string[]>; previsto?: Record<string, string[]> };
export type Template = { key: string; name: string; triage: TriageQuestion[]; sections: TemplateSection[] };

const q = (id: string, key: string | null, layer: TemplateLayer, kind: Kind, required: Necessity, confirmation: Confirmation, label: string, hint: string, weight?: number): TemplateQuestion =>
  ({ id, key, layer, kind, required, confirmation, label, hint, ...(weight ? { weight } : {}) });

export const ACADEMIA: Template = {
  key: "academia",
  name: "Academia",
  triage: [
    { id: "S1", label: "A academia já está funcionando?", options: [{ value: "funcionando", label: "Já está funcionando" }, { value: "preparacao", label: "Ainda em preparação para inaugurar" }],
      previsto: { preparacao: ["P01", "P02", "P08", "H01", "H02", "H03"] } },
    { id: "S2", label: "Há outras unidades?", options: [{ value: "sim", label: "Sim" }, { value: "nao", label: "Não" }], dispenses: { nao: ["A09", "H03"] } },
    { id: "S3", label: "Oferecem aula experimental?", options: [{ value: "sim", label: "Sim" }, { value: "nao", label: "Não" }], dispenses: { nao: ["P04"] } },
    { id: "S4", label: "Têm aulas coletivas?", options: [{ value: "sim", label: "Sim" }, { value: "nao", label: "Não" }], dispenses: { nao: ["M02"] } },
    { id: "S5", label: "Aceitam menores de idade?", options: [{ value: "sim", label: "Sim" }, { value: "nao", label: "Não" }], dispenses: { nao: ["R04"] } },
  ],
  sections: [
    {
      key: "a_academia", title: "A academia", intro: "Quem é a academia e como falar com ela. Pode deixar em branco o que não souber.",
      questions: [
        q("A01", "nome_comercial", "identity", "nova", "essencial", "padrao", "Nome comercial e razão social", "O nome pelo qual a academia é conhecida e, se for diferente, a razão social. Não precisa de CPF nem de endereço residencial.", 2),
        q("A02", "sobre", "identity", "adaptada", "essencial", "padrao", "O que a academia oferece?", "Em poucas frases: o que é, desde quando existe e para quem.", 2),
        q("A03", "situacao", "identity", "nova", "essencial", "padrao", "A academia já está funcionando? Quando inaugurou ou vai inaugurar?", "Diga se está em funcionamento ou em preparação, e a data de inauguração.", 2),
        q("A04", "endereco", "operations", "adaptada", "essencial", "padrao", "Onde fica e como chegar?", "Endereço, pontos de referência, estacionamento e acessibilidade.", 2),
        q("A05", "diferenciais", "identity", "adaptada", "opcional", "padrao", "Estrutura e diferenciais", "Áreas, equipamentos, método, ambiente e o que destaca a academia."),
        q("A06", "publico", "identity", "reutilizada", "opcional", "padrao", "Quem são os clientes?", "Faixa etária, objetivos mais comuns, de onde costumam chegar (Instagram, indicação, empresas)."),
        q("A07", "contatos", "operations", "adaptada", "essencial", "padrao", "Contatos oficiais", "Telefone, WhatsApp e e-mail da academia. Use canais profissionais, não pessoais.", 2),
        q("A08", "presenca_digital", "operations", "nova", "opcional", "padrao", "Links oficiais da academia", "Site, Instagram, Facebook, TikTok, YouTube, LinkedIn, Google Maps ou Perfil da Empresa, WhatsApp comercial, link de matrícula ou aula experimental e outros. Os links ficam registrados como referência: a Naya não lê o conteúdo deles."),
        q("A09", "unidades", "identity", "nova", "condicional", "padrao", "Outras unidades e particularidades desta unidade", "Se há outras unidades e o que muda nesta."),
      ],
    },
    {
      key: "planos_matricula", title: "Planos e matrícula", intro: "Só informe o que a academia realmente pratica. Preço, taxa e condição que ninguém confirmou não entram.",
      questions: [
        q("P01", "planos", "operations", "nova", "essencial", "reforcada", "Planos e preços", "Para cada plano: nome, preço (só se você confirma), periodicidade e o que está incluído.", 2),
        q("P02", "taxas", "operations", "nova", "condicional", "reforcada", "Taxas adicionais", "Matrícula, anuidade, avaliação, armário: o quê, quanto e quando incide."),
        q("P03", "matricula", "operations", "nova", "essencial", "reforcada", "Como é a matrícula?", "Passo a passo, documentos exigidos, idade mínima, presencial ou online.", 2),
        q("P04", "experimental", "operations", "nova", "condicional", "reforcada", "Aula experimental e visitas", "Se é gratuita ou cobrada, condições de participação, duração, se exige agendamento, regras e restrições. É só informação: não cria reserva."),
        q("P05", "fidelidade", "policy", "nova", "condicional", "reforcada", "Fidelidade e renovação", "Prazo mínimo, renovação automática e o que acontece ao fim do prazo."),
        q("P06", "pagamento", "operations", "adaptada", "essencial", "reforcada", "Formas de pagamento", "Pix, cartão, recorrente, boleto, dia de vencimento e parcelamento.", 2),
        q("P07", "convenios", "operations", "adaptada", "condicional", "reforcada", "Convênios e condições comerciais", "Plataformas de benefício e empresas parceiras aceitas, e para quais planos."),
        q("P08", "promocoes", "operations", "reutilizada", "condicional", "reforcada", "Promoções em vigor", "O que vale agora, as regras e até quando. Deixe em branco se não houver."),
      ],
    },
    {
      key: "modalidades_equipe", title: "Modalidades, aulas e equipe", intro: "Informação para atender o cliente. Nada aqui cria agenda ou cadastro.",
      questions: [
        q("M01", "modalidades", "operations", "nova", "essencial", "padrao", "Modalidades e serviços oferecidos", "Cada modalidade com uma descrição curta, nível e público (crianças, idosos, gestantes).", 2),
        q("M02", "grade_aulas", "operations", "nova", "condicional", "reforcada", "Grade de aulas e regras de participação", "Onde o aluno consulta a grade (ou um resumo), lotação, reserva e tolerância de atraso. Não cole a grade inteira."),
        q("M03", "equipe_institucional", "identity", "nova", "opcional", "padrao", "Instrutores e equipe", "Função e especialidade, como a academia apresenta a equipe. Sem dados pessoais, só o que pode ser divulgado."),
        q("M04", "quem_atende", "operations", "nova", "essencial", "reforcada", "Quem atende cada assunto e como encaminhar", "Área, função do responsável, horário e canal profissional. Os critérios de transferência ficam em \"Limites da IA\".", 2),
      ],
    },
    {
      key: "horarios", title: "Horários", intro: "Horário de funcionamento é diferente da grade de aulas.",
      questions: [
        q("H01", "horarios", "operations", "adaptada", "essencial", "reforcada", "Horário de funcionamento", "Por dia da semana e feriados; diga se a recepção abre em outro horário. Não é a grade de aulas.", 2),
        q("H02", "picos", "operations", "nova", "opcional", "padrao", "Horários mais cheios e mais tranquilos", "Quando costuma lotar e quando é mais tranquilo."),
        q("H03", "horarios_unidades", "operations", "nova", "condicional", "padrao", "Diferenças de horário entre unidades", "O que muda de uma unidade para outra."),
      ],
    },
    {
      key: "regras_casa", title: "Regras da casa", intro: "Descreva a regra, não casos de pessoas.",
      questions: [
        q("R01", "cancelamento", "policy", "adaptada", "essencial", "reforcada", "Cancelamento do plano", "Como pedir, prazo de aviso, multa (se houver) e o que acontece com o pagamento.", 2),
        q("R02", "trancamento", "policy", "nova", "condicional", "reforcada", "Trancamento", "Quando pode, por quanto tempo e quais documentos."),
        q("R03", "convidados", "policy", "nova", "opcional", "padrao", "Acesso de convidados", "Pode? Quantas vezes? Como funciona."),
        q("R04", "menores", "policy", "nova", "condicional", "reforcada", "Regras para menores", "Idade mínima, autorização do responsável e acompanhante. Só a regra, sem dados de menores."),
        q("R05", "atestados", "policy", "nova", "condicional", "reforcada", "Atestados e procedimentos administrativos", "A regra geral: o que a academia exige (atestado, avaliação) e quando. Sem identificar pessoas e sem dados de saúde de alunos."),
        q("R06", "uso_espacos", "policy", "nova", "opcional", "padrao", "Uso de equipamentos e espaços", "Vestiário, armário, toalha, equipamentos e objetos perdidos."),
        q("R07", "convivencia", "policy", "nova", "opcional", "padrao", "Regras de convivência", "Conduta, vestuário, celular e fotos, o que é proibido."),
        q("R08", "excecoes", "policy", "nova", "opcional", "reforcada", "Restrições e exceções", "Casos especiais e quem pode autorizá-los."),
        q("R09", "garantia", "policy", "adaptada", "condicional", "reforcada", "Reembolso ou devolução", "Prazos e condições. Deixe em branco se não houver."),
      ],
    },
    {
      key: "jeito_de_falar", title: "Jeito de falar", intro: "A Naya é sempre a Naya. Aqui você diz como ela deve soar.",
      questions: [
        q("V01", "tom", "voice", "adaptada", "essencial", "padrao", "Como a Naya deve soar?", "Como falaria alguém da recepção: descontraído ou mais formal, uso de emoji, você ou senhor(a), expressões da casa, frases curtas como no WhatsApp. Dê 2 ou 3 exemplos de frases suas.", 2),
        q("V02", "evitar", "voice", "reutilizada", "opcional", "padrao", "Palavras e promessas proibidas", "O que a Naya nunca deve escrever (por exemplo, \"resultado garantido\", gírias, falar de concorrentes)."),
      ],
    },
    {
      key: "perguntas_frequentes", title: "Perguntas frequentes", intro: "As dúvidas que mais chegam e a resposta oficial. Não precisa de dez: informe as que souber.",
      questions: [
        q("F01", null, "faq", "adaptada", "opcional", "reforcada", "Perguntas frequentes e respostas oficiais", "Escreva a pergunta e a resposta, uma por vez. Não cole conversas reais nem inclua nomes ou telefones."),
      ],
    },
    {
      key: "limites_ia", title: "Limites da IA", intro: "O que a Naya não faz e quando chama uma pessoa. É o que dá segurança.",
      questions: [
        q("L01", "nunca", "limit", "adaptada", "essencial", "reforcada", "O que a Naya não pode prometer nem decidir", "Promessas, descontos, confirmações de pagamento e decisões fora da alçada dela.", 3),
        q("L02", "transferir", "limit", "adaptada", "essencial", "reforcada", "Quando passar para uma pessoa", "Reclamação, pedido de desconto, cancelamento, assunto delicado ou pedido do aluno; e como tratar conflitos.", 3),
        q("L03", "esclarecer", "limit", "nova", "opcional", "padrao", "Quando pedir esclarecimentos antes de responder", "Casos em que a Naya deve perguntar em vez de responder."),
        q("L04", "cobranca", "limit", "nova", "essencial", "reforcada", "Dúvidas de cobrança", "O que a Naya pode dizer e quando passa a uma pessoa. Ela nunca inventa débito nem confirma pagamento sem fonte. Descreva a regra, sem listar alunos.", 3),
        q("L05", "saude_treino", "limit", "nova", "essencial", "reforcada", "Dúvidas de saúde, lesão e treino", "O que a Naya não responde (diagnóstico, tratamento, treino individual) e para quem encaminhar. Descreva regras, não casos de pessoas.", 3),
        q("L06", "urgencias", "limit", "reutilizada", "opcional", "reforcada", "Urgências", "O que orientar em mal-estar ou acidente na academia e quem avisar."),
      ],
    },
  ],
};

export const TEMPLATES: Template[] = [ACADEMIA];

export const templateQuestions = (t: Template) => t.sections.flatMap((s) => s.questions.map((x) => ({ ...x, section: s.key, sectionTitle: s.title })));
