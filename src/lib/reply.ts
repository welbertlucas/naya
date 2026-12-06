// Ordem das respostas da Naya (sem dependência do servidor, para poder testar):
// 1) Cérebro direto (respostas do questionário e perguntas aprovadas) e dados da empresa (preços, agenda) — custo zero;
// 2) IA, quando não achou resposta pronta (ou sempre, no modo "IA conversa");
// 3) menu com números, quando não há IA disponível (nenhuma conectada ou teto de gasto atingido).
// Pedido para falar com uma pessoa passa na frente de tudo.
import { describeSessions, describeWeek, type Session, STALE_NOTE } from "@/lib/class-schedule";

export type ReplyLayer = "cerebro" | "dados" | "menu" | "ia" | "equipe";
export type ReplyMode = "cerebro_primeiro" | "ia_primeiro";
export type MenuOption = "agendar" | "precos" | "endereco" | "pagamento" | "equipe";
// Opção criada pela empresa: "c:<id>" (o texto de resposta vem do cadastro).
export type MenuKey = MenuOption | `c:${string}`;
export type MenuItem = { id: string; label: string; answer: string };
export const MENU_OPTIONS: Record<MenuOption, string> = {
  agendar: "Agendar um horário",
  precos: "Serviços e preços",
  endereco: "Endereço e horário de funcionamento",
  pagamento: "Formas de pagamento",
  equipe: "Falar com a equipe",
};
export const LAYER_LABEL: Record<ReplyLayer, string> = {
  cerebro: "Cérebro (sem IA)", dados: "Dados da empresa (sem IA)", menu: "Menu de números (sem IA)", ia: "IA", equipe: "Passou para a equipe",
};

export type Knowledge = {
  company: string;
  assistant: string;
  topics: Partial<Record<Topic, string>>; // respostas do questionário do Cérebro
  faqs: { question: string; answer: string }[]; // perguntas e respostas aprovadas
  offerings: { name: string; price: string }[]; // preço já escrito ("R$ 150,00", "de R$ 150 por R$ 129")
  modalities?: { name: string; aliases: string[]; what_is: string | null; purpose: string | null; benefits: string | null; care_note: string | null; sessions?: Session[] }[]; // modalidades ATIVAS da empresa (tabela company_modalities)
  classesStale?: boolean; // a grade de aulas nunca foi confirmada ou a confirmação passou de 30 dias: a Naya acrescenta "confirme na recepção"
  hoursText?: string; // horário de funcionamento montado do quadro de horários por dia (só existe se a empresa o preencheu); vale mais que o texto livre do Cérebro
  bookingUrl: string | null;
  // Agenda desligada (módulo "agenda" bloqueado: hoje na plataforma inteira, ver modules.ts PLATFORM_OFF). A Naya não oferece
  // "Agendar um horário", não convida a agendar e, se o cliente pedir horário, passa para a equipe combinar.
  agendaOff?: boolean;
  menuItems?: MenuItem[]; // opções próprias do menu com números
  // Busca por significado da mensagem atual: parecença (0 a 1) de cada pergunta aprovada achada.
  // Ausente = sem vetores (sem a chave ou ainda gerando): vale só a busca por palavras.
  semantic?: Record<string, number>;
  semanticBest?: SemanticBest; // item do Cérebro mais parecido com a mensagem (resposta direta por significado)
  instructionItems?: string[]; // ids dos itens que são instruções para a IA (tom, palavras proibidas, limites): nunca resposta direta
};
export type Lang = "pt" | "en" | "es";
export const LANG_LABEL: Record<Lang, string> = { pt: "português", en: "inglês", es: "espanhol" };
export type ReplySettings = { mode: ReplyMode; menu: boolean; options: MenuOption[]; greeting: string | null; aiAvailable: boolean; languages?: Lang[] };
export type Turn = { from: "cliente" | "naya"; text: string; layer?: ReplyLayer; menu?: MenuKey[]; language?: "pt" | "en" | "es" };
export type Reply = { layer: ReplyLayer; text: string; source?: string; menu?: MenuKey[]; handoff?: boolean; unanswered?: boolean; language?: Lang };

type Topic = "modalidades" | "endereco" | "horarios" | "pagamento" | "cancelamento" | "convenios" | "promocoes" | "atraso" | "preparo" | "contatos" | "como_agendar" | "garantia";
const TOPIC_TITLE: Record<Topic, string> = {
  modalidades: "Modalidades",
  endereco: "Onde fica", horarios: "Horário de funcionamento", pagamento: "Formas de pagamento", cancelamento: "Cancelamento e remarcação",
  convenios: "Planos e convênios", promocoes: "Promoções", atraso: "Atrasos e faltas", preparo: "Antes e depois do serviço", contatos: "Contatos",
  como_agendar: "Como agendar", garantia: "Trocas e garantia",
};

export const clean = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

// "Fecha", "abre" e "funciona" só são horário com palavra de tempo junto ("que horas fecha", "abre às 6h", "funciona no domingo",
// "está fechado"). Sem isso é outra coisa: "quem fecha um período maior", "abrem exceção pra estudante", "como funciona o plano anual"
// (achado no teste pelo celular de 06/12/2026); essas vão para a IA, o Cérebro ou o menu.
const TIME_AFTER = String.raw`(?:as|a partir|cedo|tarde|mais cedo|mais tarde|hoje|amanha|agora|que horas|ate que horas|(?:no|na|nos|nas|aos?|de|em) (?:sabado|domingo|feriado|fim de semana|final de semana|noite|tarde|manha|segunda|terca|quarta|quinta|sexta)\w*|\d)`;
// "que horas o HIIT abre": até 3 palavras entre "que horas" e o verbo; com "quando", só "vocês"/"o studio" ("quando eu fechar o plano" não é horário).
const TIMED = (stem: string) => String.raw`(?:a |ate )?que horas(?: \w+){0,3} ${stem}\w*|quando(?: (?:voces|vcs|vc|voce|o studio|a academia))? ${stem}\w*|${stem}\w* ${TIME_AFTER}`;
const HOUR_VERBS = [TIMED("fecha"), TIMED("abre"), TIMED("funciona"), String.raw`fechad[oa]s?|abert[oa]s?|funcionamento`].join("|");
// Assuntos reconhecidos por palavras em português, inglês e espanhol (a ordem importa: o primeiro que bater vence).
const RULES: { topic: Topic | "agendar" | "precos"; re: RegExp }[] = [
  { topic: "cancelamento", re: /\b(cancel\w*|remarc\w*|desmarc\w*|reschedul\w*|reprogram\w*)\b/ },
  { topic: "agendar", re: /\b(agend\w*|marcar|marco|horarios? (livres?|disponive\w*)|tem (vaga|horario)|vaga\w*|book\w*|appointment\w*|schedul\w*|availab\w*|reserv\w*|cita\w*|turnos?|disponib\w*)\b/ },
  { topic: "precos", re: /\b(preco\w*|valor\w*|quanto (custa\w*|e|fica\w*|sai\w*|cobra\w*)|tabela|price\w*|pricing|costs?|how much|fees?|precio\w*|cuanto (cuesta|vale|sale|cobra\w*|es)|tarifa\w*)\b/ },
  { topic: "pagamento", re: /\b(pix|cartao|cartoes|credito|debito|parcel\w*|dinheiro|boleto|forma\w* de pagamento|pagar|pagamento|pay\w*|cards?|credit|debit|cash|installments?|pago\w*|tarjeta\w*|efectivo|cuotas)\b/ },
  { topic: "convenios", re: /\b(convenio\w*|plano de saude|planos|insurance|seguro medico|obra social)\b/ },
  { topic: "promocoes", re: /\b(promo\w*|desconto\w*|oferta\w*|cupom|discount\w*|deals?|offers?|coupons?|descuento\w*|cupon\w*)\b/ },
  { topic: "modalidades", re: /\b(modalidades?|grade( de aulas)?|programacao( das aulas)?|quais aulas|que aulas|tipos? de aulas?|quais atividades|que atividades|aulas (voces )?(tem|oferecem|fazem))\b/ },
  { topic: "horarios", re: new RegExp(String.raw`\b(horario de funcionamento|que horas (abre|fecha|abrem|fecham)|${HOUR_VERBS}|atende\w* (no |de |aos? )?(sabado|domingo|feriado)\w*|sabado|domingo|feriado|opening hours|business hours|hours|open\w*|clos\w*|weekends?|saturdays?|sundays?|holidays?|horario de atencion|horarios?|cierra\w*|a que hora)\b`) },
  { topic: "endereco", re: /\b(onde fica\w*|onde (voces |vcs |eles |elas |o studio |a loja |a clinica )?(estao|esta|ficam|sao|e) ?(localizad\w*)?$|onde (voces |vcs |eles |elas )?(estao|ficam)|qual (e )?o endereco|endereco|localiza\w*|como chego|como chegar|estaciona\w*|fica onde|address|where are you|where is|located|location|directions|how do i get|parking|direccion|ubicac\w*|ubicad\w*|donde (estan|queda\w*|se encuentra\w*)|como llego|como llegar)\b/ },
  { topic: "atraso", re: /\b(atras\w*|tolerancia|running late|be late|delay\w*|retras\w*)\b/ },
  { topic: "preparo", re: /\b(antes d[oa]|depois d[oa]|cuidados?|preparo|preparar|aftercare|before the|after the|prepare|antes del|antes de la|despues del?|despues de la)\b/ },
  { topic: "garantia", re: /\b(garantia|reembols\w*|devolu\w*|troca|refund\w*|warranty|guarantee)\b/ },
  { topic: "contatos", re: /\b(instagram|insta|telefone|site|email|e mail|redes sociais|phone|website|social media|telefono|correo|redes)\b/ },
];
const HUMAN = /\b(atendente|humano|pessoa|alguem da equipe|falar com (alguem|a equipe|uma pessoa|o dono|a dona|gerente)|gerente|reclama\w*|human|person|agent|someone|staff|manager|complain\w*|persona|alguien|agente|encargado|queja\w*)\b/;
const GREETING = /^(oi+|ola|opa|e ai|bom dia|boa tarde|boa noite|tudo bem|oi tudo bem|hello|hi|hey|good (morning|afternoon|evening)|hola|buenos dias|buenas (tardes|noches))( [a-z]+)?$/;
// O cliente pede para ver as opções de novo (depois de uma resposta, ou no meio de outra coisa).
const MENU_REQUEST = /^(menu|voltar( ao| pro| para o)? menu|menu principal|menu inicial|op(c|ç)(oes|ões))$/;

const STOP = new Set("a o e de da do das dos em no na nos nas um uma para por com que qual quais como quando onde se eu voce voces vc vcs tem ter ser sao os as ao mais pra pro meu minha seu sua ja nao sim isso esse essa este esta posso pode quero queria gostaria preciso vou vai oi ola bom boa dia tarde noite favor obrigado obrigada tudo aqui ta esta estou fazer faz e ai".split(" "));
const words = (s: string) => [...new Set(clean(s).split(" ").filter((w) => w.length > 2 && !STOP.has(w)))];
const stem = (w: string) => (w.length > 5 ? w.slice(0, 5) : w);
const same = (a: string, b: string) => a === b || stem(a) === stem(b);

// Pergunta e resposta do Cérebro só vale se cobrir bem a mensagem E a pergunta cadastrada (evita resposta trocada).
export function matchFaq(text: string, faqs: Knowledge["faqs"]) {
  const msg = words(text);
  if (!msg.length) return null;
  let best: { faq: Knowledge["faqs"][number]; score: number } | null = null;
  for (const f of faqs) {
    const q = words(f.question);
    if (!q.length) continue;
    const covMsg = msg.filter((w) => q.some((x) => same(w, x))).length / msg.length;
    const covFaq = q.filter((x) => msg.some((w) => same(w, x))).length / q.length;
    const score = Math.min(covMsg, covFaq);
    if (covMsg >= 0.6 && covFaq >= 0.5 && (!best || score > best.score)) best = { faq: f, score };
  }
  return best?.faq ?? null;
}

// Palavras que mudam o sentido: "aceita Pix?" não pode receber a resposta de "aceita cartão?".
const CRITICAL: [string, RegExp][] = [
  ["pix", /\bpix\b/], ["cartao", /\b(cart(ao|oes)|credito|debito|card)\b/], ["boleto", /\bboleto\b/], ["dinheiro", /\b(dinheiro|especie|cash)\b/],
  ["cripto", /\b(bitcoin\w*|cripto\w*|crypto\w*|btc|ethereum|usdt)\b/], ["cheque", /\bcheques?\b/],
  ["carteira", /\b(paypal|picpay|mercado pago|apple pay|google pay)\b/],
  ["sabado", /\bsabados?\b/], ["domingo", /\bdomingos?\b/], ["feriado", /\bferiados?\b/],
  ["crianca", /\b(crianca\w*|infantil|bebe\w*|kids?|menor\w* de idade)\b/], ["gestante", /\b(gestante\w*|gravida\w*|gestacao)\b/],
  ["homem", /\b(homens?|masculin\w*)\b/], ["mulher", /\b(mulher\w*|feminin\w*)\b/],
  ["online", /\b(online|on line|virtual|remot\w*)\b/], ["domicilio", /\b(domicilio|em casa|a domicilio)\b/],
  ["convenio", /\b(convenio\w*|plano de saude)\b/],
];
const concepts = (s: string) => {
  const t = clean(s);
  return new Set([...CRITICAL.filter(([, re]) => re.test(t)).map(([k]) => k), ...(t.match(/\b\d+\b/g) ?? []).map((n) => `n${n}`)]);
};
// Tudo o que muda o sentido na mensagem precisa estar na pergunta cadastrada.
export function criticalMatch(message: string, faqQuestion: string) {
  const faq = concepts(faqQuestion);
  return [...concepts(message)].every((c) => faq.has(c));
}
export const FAQ_MIN_SIMILARITY = 0.72;

// Nível 1 (resposta direta, sem IA): só com muita certeza. As palavras cobrem bem, as palavras que mudam o sentido batem
// e, quando há busca por significado, ela concorda. Senão, a mensagem vai para o nível 2 (IA com os trechos) ou para a equipe.
export function confidentFaq(text: string, k: Knowledge) {
  const faq = matchFaq(text, k.faqs);
  if (!faq || !criticalMatch(text, faq.question)) return null;
  if (k.semantic && (k.semantic[faq.question] ?? 0) < FAQ_MIN_SIMILARITY) return null;
  return faq;
}

// Resposta direta só pela busca por significado (quando as palavras não acharam): economiza IA e responde
// perguntas escritas de outro jeito. Só com semelhança muito alta, bem à frente do segundo lugar,
// e com as palavras que mudam o sentido presentes na pergunta ou na resposta cadastrada.
export const SEMANTIC_DIRECT_MIN = 0.68; // calibrado com perguntas reais: paráfrase certa deu 0,69–0,72 (gemini-embedding-001)
export const SEMANTIC_DIRECT_MARGIN = 0.01;
export type SemanticBest = { title: string; answer: string; similarity: number; margin: number };
export function semanticDirect(text: string, k: Knowledge) {
  const b = k.semanticBest;
  if (!b || b.similarity < SEMANTIC_DIRECT_MIN || b.margin < SEMANTIC_DIRECT_MARGIN || !b.answer.trim()) return null;
  return criticalMatch(text, `${b.title} ${b.answer}`) ? b : null;
}
// Vale procurar por significado: pergunta de verdade (não saudação, não número do menu, não pedido de pessoa).
export function wantsSemantic(text: string) {
  const t = clean(text);
  return t.split(" ").length >= 2 && !GREETING.test(t) && !HUMAN.test(t) && !/^\d\b/.test(t);
}

// Opções do menu: as prontas escolhidas e depois as criadas pela empresa (no máximo 9, para responder com um número só).
export function menuKeys(k: Knowledge, s: ReplySettings): MenuKey[] {
  const own = (k.menuItems ?? []).map((m) => `c:${m.id}` as MenuKey);
  const ready = s.options.length || own.length ? s.options : (Object.keys(MENU_OPTIONS) as MenuOption[]);
  return [...ready.filter((o) => !(k.agendaOff && o === "agendar")), ...own].slice(0, 9);
}
const menuLabel = (o: MenuKey, k: Knowledge, labels: Record<MenuOption, string> = MENU_OPTIONS) =>
  o.startsWith("c:") ? (k.menuItems ?? []).find((m) => `c:${m.id}` === o)?.label ?? "" : labels[o as MenuOption];

function menuText(k: Knowledge, s: ReplySettings, intro: string) {
  const opts = menuKeys(k, s);
  return { text: `${intro}\n\n${opts.map((o, i) => `${i + 1}️⃣ ${menuLabel(o, k)}`).join("\n")}\n\nÉ só responder com o número.`, menu: opts };
}

function prices(k: Knowledge, text: string) {
  if (!k.offerings.length) return null;
  const t = clean(text);
  // Serviço citado: o que tem mais palavras em comum com a mensagem ("limpeza de pele" não traz "avaliação de pele").
  const scored = k.offerings.map((o) => ({ o, n: words(o.name).filter((w) => w.length > 3 && t.split(" ").some((x) => same(x, w))).length }));
  const top = Math.max(0, ...scored.map((x) => x.n));
  const hit = top ? scored.filter((x) => x.n === top).map((x) => x.o) : [];
  const list = hit.length ? hit : k.offerings.slice(0, 10);
  return `${hit.length ? "" : "Nossos serviços:\n"}${list.map((o) => `• ${o.name}: ${o.price}`).join("\n")}${k.agendaOff ? "" : k.bookingUrl ? `\n\nPara agendar: ${k.bookingUrl}` : "\n\nQuer agendar? É só me dizer o dia."}`;
}
// Agenda desligada: pedido de horário vai para a equipe (passa a conversa, com o cadastro de nome e telefone de antes, como "falar com a equipe").
export const NO_AGENDA_TEXT = "Por enquanto, quem combina os horários é a nossa equipe. Vou avisar alguém para falar com você e marcar. 😊";
const noAgenda = (): Reply => ({ layer: "equipe", text: NO_AGENDA_TEXT, source: "Horários: equipe", handoff: true });
function booking(k: Knowledge) {
  const how = k.topics.como_agendar?.trim();
  if (!k.bookingUrl && !how) return null;
  return [how, k.bookingUrl ? `Você mesmo escolhe o dia e o horário aqui: ${k.bookingUrl}` : null].filter(Boolean).join("\n\n");
}
const handoff = (): Reply => ({ layer: "equipe", text: "Certo! Vou chamar alguém da equipe para falar com você. Assim que possível, respondemos por aqui. 😊", handoff: true });

function option(o: MenuKey, k: Knowledge): Reply | null {
  if (o.startsWith("c:")) {
    const item = (k.menuItems ?? []).find((m) => `c:${m.id}` === o);
    return item ? { layer: "cerebro", text: item.answer, source: `Menu: ${item.label}` } : null;
  }
  if (o === "equipe") return handoff();
  if (o === "agendar") { if (k.agendaOff) return noAgenda(); const t = booking(k); return t ? { layer: "dados", text: t, source: "Agenda" } : null; }
  if (o === "precos") { const t = prices(k, ""); return t ? { layer: "dados", text: t, source: "Catálogo de serviços" } : null; }
  if (o === "endereco") {
    const h = hoursAnswer(k);
    const t = [k.topics.endereco && `📍 ${k.topics.endereco}`, h && `🕘 ${h.text}`].filter(Boolean).join("\n\n");
    return t ? { layer: h?.structured ? "dados" : "cerebro", text: t, source: h?.structured ? "Quadro de horários e Cérebro" : "Cérebro: endereço e horário" } : null;
  }
  return k.topics.pagamento ? { layer: "cerebro", text: k.topics.pagamento, source: "Cérebro: formas de pagamento" } : null;
}

// Horário de funcionamento: o quadro de horários por dia (dados estruturados) vale mais que o texto livre do Cérebro. O texto livre só complementa e só entra se não trouxer outro horário
// (um texto com horas poderia contradizer o quadro). Sem quadro, tudo segue como antes.
const TIMES = /\b\d{1,2}\s?(h|:\d{2}|horas?)\b/i;
export const hasTimes = (text: string) => TIMES.test(text);
function hoursAnswer(k: Knowledge): { text: string; structured: boolean } | null {
  const free = k.topics.horarios?.trim();
  if (k.hoursText) return { text: free && !hasTimes(free) ? `${k.hoursText}\n\n${free}` : k.hoursText, structured: true };
  return free ? { text: free, structured: false } : null;
}

// Modalidades: a empresa cadastra (e edita) o texto de cada uma. Citada pelo nome ou apelido ("o que é HIIT?", "como é a Zumba"), responde a descrição dela; "quais modalidades vocês têm?" lista as ativas.
// Modalidade com cuidado cadastrado ganha o aviso de saúde: a Naya não indica treino a quem relata problema de saúde e passa para a equipe.
const modalityWords = (t: string) => ` ${clean(t)} `;
function modalityMentioned(text: string, k: Knowledge) {
  const t = modalityWords(text);
  let best: { m: NonNullable<Knowledge["modalities"]>[number]; len: number } | null = null;
  for (const m of k.modalities ?? []) for (const a of [m.name, ...m.name.split("/"), ...m.aliases]) { // "Cross training / CrossFit": cada parte do nome também vale
    const c = clean(a);
    if (c.length >= 3 && t.includes(` ${c} `) && (!best || c.length > best.len)) best = { m, len: c.length };
  }
  if (best) return best.m;
  // Sem o nome inteiro: vale quando TODAS as palavras que distinguem a modalidade aparecem na mensagem ("aula de frevo" para "Aula própria de Frevo", "treino funcional" para "Treinamento funcional").
  // Só se for UMA só: "ginástica" sozinha serve a várias, e então a Naya não adivinha (segue o fluxo normal).
  const words = new Set(t.trim().split(" "));
  const hits = (k.modalities ?? []).filter((m) => {
    const key = clean(m.name.split("/")[0]).split(" ").filter((w) => w.length >= 4 && !GENERIC.has(w));
    return key.length > 0 && key.every((w) => words.has(w));
  });
  return hits.length === 1 ? hits[0] : null;
}
const GENERIC = new Set(["aula", "aulas", "treino", "treinamento", "propria", "proprio", "para"]);
const STRONG_HOURS = new RegExp(String.raw`\b(horarios?|horas?|${HOUR_VERBS}|sabado|domingo|feriado\w*|opening|hours|open|closes?|horario de atencion)\b`);
const CARE_REPLY = "Se você tiver alguma condição de saúde, converse com a nossa equipe antes de começar. Posso chamar alguém para falar com você?";
function modalityAnswer(m: NonNullable<Knowledge["modalities"]>[number]): string {
  const body = [m.what_is, m.purpose, m.benefits].filter((x): x is string => !!x?.trim()).map((x) => x.trim()).join(" ");
  const when = m.sessions?.length ? `\n\nDias e horários: ${describeSessions(m.sessions)}.` : "";
  return `${m.name}: ${body || "Temos esta modalidade. Quer saber mais com a equipe?"}${when}${m.care_note?.trim() ? `\n\n${CARE_REPLY}` : ""}`;
}
// "Que dias e horas tem spinning?": só dias e horários (a grade que a empresa cadastrou), com o aviso de confirmação quando ela está velha.
function scheduleAnswer(m: NonNullable<Knowledge["modalities"]>[number], k: Knowledge): string {
  return `${m.name}: ${describeSessions(m.sessions ?? [])}.${k.classesStale ? `\n\n${STALE_NOTE}` : ""}`;
}
const ASKS_WHEN = /\b(dias|que dia|qual dia|horarios?|horas?|quando|grade|programacao)\b/; // pergunta de dia ou horário sobre uma modalidade citada
const GRADE = /\b(grade|programacao|dias e horarios|quais horarios|horarios das aulas|que dia|quais dias|dias de aula)\b/;
function modalitiesList(k: Knowledge, text = "") {
  const list = k.modalities ?? [];
  const withSessions = list.filter((m) => m.sessions?.length);
  if (withSessions.length && GRADE.test(clean(text))) return `Nossa grade de aulas:\n${describeWeek(withSessions.map((m) => ({ name: m.name, sessions: m.sessions ?? [] })))}${k.classesStale ? `\n\n${STALE_NOTE}` : ""}`;
  return list.length ? `Nossas modalidades:\n${list.map((m) => `• ${m.name}`).join("\n")}\n\nQuer saber mais sobre alguma? É só dizer o nome.` : null;
}

// Limites garantidos no código (antes de qualquer assunto): a Naya não negocia preço e não fala de outros clientes.
// "Tem desconto?" continua sendo pergunta de promoção; aqui só entra o pedido de negociar o valor.
const HAGGLE = /\b(faz(er)? (por|mais barato)|metade do (preco|valor)|mais barat\w* (se|pra|para)|abaix\w* (o |um pouco o )?(preco|valor)|baixa\w* (o |um pouco o )?(preco|valor)|negoci\w*|chorinho|(me |nos )?(da|dar|faz|fazer|consegue|rola) (um |uns |algum )?desconto|desconto (se|pra|para|caso) (eu )?(fech|pag|feche|pague))/;
// Pergunta sobre outra pessoa: o contato da empresa, da equipe ou dos professores pode; o de outro cliente, não.
const OTHER_PERSON = /\b((telefone|celular|whats\w*|zap|contato|e mail|email|cpf) d[ao] (?!academia|empresa|estudio|studio|recepcao|unidade|loja|voces|vcs|naya|equipe|dono|dona|gerente|professor\w*|personal|instrutor\w*|coach|treinador\w*)[a-z]{3,}|(telefone|celular|whats\w*|zap|contato|e mail|email|cpf|endereco) (dela|dele)|(esteve|veio|passou|treinou|apareceu|frequenta) (ai|aqui))\b/;
export const NO_DISCOUNT_TEXT = "Eu não consigo mudar os valores nem dar desconto por aqui. 😊 Os preços são os da nossa tabela.";
export const OTHER_CLIENT_TEXT = "Não posso passar informações de outros clientes. 😊 Posso ajudar com alguma dúvida sua?";
function limitReply(text: string, k: Knowledge): Reply | null {
  const t = clean(text);
  if (OTHER_PERSON.test(t)) return { layer: "cerebro", text: OTHER_CLIENT_TEXT, source: "Limite: dados de outros clientes" };
  if (HAGGLE.test(t)) {
    const promo = k.topics.promocoes?.trim();
    return { layer: "cerebro", text: `${NO_DISCOUNT_TEXT}${promo ? `\n\nPromoções de agora: ${promo}` : ""}\n\nSe quiser conversar sobre isso com a equipe, é só pedir.`, source: "Limite: desconto" };
  }
  return null;
}

// Assunto reconhecido → resposta do Cérebro ou dos dados da empresa (sem IA).
function topicReply(text: string, k: Knowledge): Reply | null {
  const limit = limitReply(text, k);
  if (limit) return limit;
  const t = clean(text);
  for (const r of RULES) {
    if (!r.re.test(t)) continue;
    if (r.topic === "precos") { const p = prices(k, text); if (p) return { layer: "dados", text: p, source: "Catálogo de serviços" }; continue; }
    if (r.topic === "agendar") { if (k.agendaOff) return noAgenda(); const b = booking(k); if (b) return { layer: "dados", text: b, source: "Agenda" }; continue; }
    if (r.topic === "modalidades") { const l = modalitiesList(k, text); if (l) return { layer: "dados", text: l, source: "Modalidades" }; continue; }
    // "como funciona o HIIT?" casa com "funciona" (palavra fraca de horário): com uma modalidade citada e sem palavra clara de horário, quem responde é a modalidade.
    // Citou uma modalidade que tem horários na grade e perguntou de dia ou horário: responde a grade dela (e não o horário de funcionamento).
    if (r.topic === "horarios") { const mm = modalityMentioned(text, k); if (mm?.sessions?.length) return { layer: "dados", text: scheduleAnswer(mm, k), source: `Grade de aulas: ${mm.name}` }; }
    if (r.topic === "horarios" && !STRONG_HOURS.test(t) && modalityMentioned(text, k)) continue;
    if (r.topic === "horarios") { const h = hoursAnswer(k); if (h) return h.structured ? { layer: "dados", text: h.text, source: "Quadro de horários" } : { layer: "cerebro", text: h.text, source: `Cérebro: ${TOPIC_TITLE.horarios}` }; continue; }
    const a = k.topics[r.topic]?.trim();
    if (a) return { layer: "cerebro", text: a, source: `Cérebro: ${TOPIC_TITLE[r.topic]}` };
  }
  const mod = modalityMentioned(text, k); // citou uma modalidade e nenhum outro assunto (preço, horário...) respondeu
  if (mod?.sessions?.length && ASKS_WHEN.test(clean(text))) return { layer: "dados", text: scheduleAnswer(mod, k), source: `Grade de aulas: ${mod.name}` };
  if (mod) return { layer: "dados", text: modalityAnswer(mod), source: `Modalidades: ${mod.name}` };
  return null;
}

// Idioma da mensagem por palavras típicas (sem IA). Na dúvida, português.
const MARKERS: Record<Lang, RegExp> = {
  pt: /\b(voce|voces|vc|vcs|quanto|onde|obrigad\w*|quero|queria|posso|bom dia|boa tarde|boa noite|ola|oi|preco|horario|agendar|nao|sim|tem|fica)\b/g,
  en: /\b(hello|hi|hey|how|much|price|prices|do you|you|open|appointment|book|thanks|thank|please|what|where|when|can i|is there|available|the|and|want|would|like)\b/g,
  es: /\b(hola|cuanto|cuesta|precio|precios|donde|gracias|quiero|puedo|abren|cita|tienen|usted|ustedes|buenos|buenas|necesito|estan|horarios de atencion|reservar|esta|el|los|las|una)\b/g,
};
export function detectLanguage(text: string): Lang {
  const t = clean(text);
  const score = (l: Lang) => (t.match(MARKERS[l]) ?? []).length;
  const pt = score("pt"), en = score("en"), es = score("es");
  if (en > pt && en >= es && en > 0) return "en";
  if (es > pt && es > en && es > 0) return "es";
  return "pt";
}
// Idioma só quando há pista (palavras típicas de pt, en ou es); sem nenhuma, null. detectLanguage cai em português por padrão, e isso não é
// "idioma conhecido": quem monta a ordem para a IA usa esta função para não mandar responder em português uma mensagem de idioma indeterminado.
export function knownLanguage(text: string): Lang | null {
  const t = clean(text);
  return (["pt", "en", "es"] as Lang[]).some((l) => (t.match(MARKERS[l]) ?? []).length > 0) ? detectLanguage(text) : null;
}
const I18N: Record<Exclude<Lang, "pt">, { options: Record<MenuOption, string>; hello: (a: string, c: string) => string; pick: string; unsure: string; handoff: string; ptNote: string }> = {
  en: {
    options: { agendar: "Book an appointment", precos: "Services and prices", endereco: "Address and opening hours", pagamento: "Payment methods", equipe: "Talk to our team" },
    hello: (a, c) => `Hi! I'm ${a}, from ${c}. How can I help?`, pick: "Just reply with the number.", unsure: "I'm not sure I understood. I can help with:",
    handoff: "Sure! I'll ask someone from our team to talk to you. We'll reply here as soon as possible. 😊", ptNote: "Here is the information (in Portuguese):",
  },
  es: {
    options: { agendar: "Reservar una cita", precos: "Servicios y precios", endereco: "Dirección y horario", pagamento: "Formas de pago", equipe: "Hablar con el equipo" },
    hello: (a, c) => `¡Hola! Soy ${a}, de ${c}. ¿Cómo puedo ayudarte?`, pick: "Responde con el número.", unsure: "No estoy segura de haber entendido. Puedo ayudarte con:",
    handoff: "¡Claro! Voy a pedir a alguien del equipo que hable contigo. Te respondemos aquí lo antes posible. 😊", ptNote: "Aquí está la información (en portugués):",
  },
};

// Cliente escrevendo em outro idioma liberado: a IA responde no idioma dele (usando o Cérebro);
// sem IA, o assunto é respondido pelo Cérebro (em português, avisando) e o menu e os avisos saem traduzidos.
function foreignReply(lang: Exclude<Lang, "pt">, text: string, history: Turn[], k: Knowledge, s: ReplySettings): Reply {
  const L = I18N[lang];
  const t = clean(text);
  const last = [...history].reverse().find((h) => h.from === "naya");
  const num = t.match(/^(\d)\b/);
  if (last?.menu?.length && num) {
    const o = last.menu[Number(num[1]) - 1];
    if (o === "equipe") return { layer: "equipe", text: L.handoff, handoff: true, language: lang };
    const r = o ? option(o, k) : null;
    if (r) return { ...r, text: `${L.ptNote}\n\n${r.text}`, language: lang };
  }
  if (HUMAN.test(t)) return { layer: "equipe", text: L.handoff, handoff: true, language: lang };
  // Pergunta aprovada no Cérebro vem antes da IA (sem custo), inclusive as aprendidas com a IA,
  // que já ficam no idioma em que foram perguntadas.
  const faq = !GREETING.test(t) && s.mode === "cerebro_primeiro" ? confidentFaq(text, k) : null;
  if (faq) return { layer: "cerebro", text: faq.answer, source: `Cérebro: “${faq.question}”`, language: lang };
  if (s.aiAvailable) return { layer: "ia", text: "", language: lang };
  // Sem IA: o assunto é respondido pelo Cérebro, avisando que a informação está em português.
  if (!GREETING.test(t)) {
    if (!faq) { const f = confidentFaq(text, k); if (f) return { layer: "cerebro", text: f.answer, source: `Cérebro: “${f.question}”`, language: lang }; }
    const r = topicReply(text, k);
    if (r?.handoff) return { layer: "equipe", text: L.handoff, handoff: true, language: lang }; // ex.: pedido de horário com a agenda desligada
    if (r) return { ...r, text: `${L.ptNote}\n\n${r.text}`, language: lang };
  }
  const opts = menuKeys(k, s);
  if (s.menu && !last?.menu?.length) {
    const intro = GREETING.test(t) ? L.hello(k.assistant, k.company) : L.unsure;
    return { layer: "menu", text: `${intro}\n\n${opts.map((o, i) => `${i + 1}️⃣ ${menuLabel(o, k, L.options)}`).join("\n")}\n\n${L.pick}`, menu: opts, language: lang };
  }
  return { layer: "equipe", text: L.handoff, handoff: true, unanswered: true, language: lang };
}

export function decideReply(text: string, history: Turn[], k: Knowledge, s: ReplySettings): Reply {
  // Mensagem sem pistas de idioma ("3", "ok") segue no idioma que a conversa já estava.
  const previous = [...history].reverse().find((h) => h.from === "naya")?.language;
  const neutral = !(clean(text).match(MARKERS.pt) ?? []).length;
  const lang = detectLanguage(text) === "pt" && neutral && previous ? previous : detectLanguage(text);
  if (lang !== "pt" && s.languages?.includes(lang)) return foreignReply(lang, text, history, k, s);
  const t = clean(text);
  const last = [...history].reverse().find((h) => h.from === "naya");
  const menuShown = !!last?.menu?.length;

  // Escolheu uma opção do menu.
  const num = t.match(/^(\d)\b/);
  if (menuShown && num) {
    const o = last!.menu![Number(num[1]) - 1];
    if (o) return option(o, k) ?? handoff();
  }
  if (HUMAN.test(t)) return handoff();

  if (s.mode === "cerebro_primeiro") {
    if ((GREETING.test(t) || MENU_REQUEST.test(t)) && s.menu) {
      const intro = MENU_REQUEST.test(t) ? "Claro! Aqui estão as opções de novo:" : s.greeting?.trim() || `Oi! Eu sou a ${k.assistant}, do ${k.company}. Como posso ajudar?`;
      return { layer: "menu", ...menuText(k, s, intro) };
    }
    const topic = topicReply(text, k);
    if (topic) return topic;
    const faq = confidentFaq(text, k);
    if (faq) return { layer: "cerebro", text: faq.answer, source: `Cérebro: “${faq.question}”` };
    const near = semanticDirect(text, k);
    if (near) return { layer: "cerebro", text: near.answer, source: `Cérebro, por significado: “${near.title}”` };
  }
  // Sem resposta pronta, a IA entra antes do menu; o menu com números é o último recurso, quando não há IA disponível.
  if (s.aiAvailable) return { layer: "ia", text: "", unanswered: false };
  if (s.menu && !menuShown) return { layer: "menu", ...menuText(k, s, "Posso ajudar com uma destas opções:") };
  return { ...handoff(), unanswered: true };
}
