// Cadastro do cliente pela conversa (sem IA): nome, WhatsApp e e-mail ditos na mensagem, quando pedir cada um,
// etiqueta de interesse no serviço e "cadastro incompleto". Sem dependência do servidor, para poder testar.
import { normalizeBrPhone } from "@/lib/phone";
import { clean } from "@/lib/reply";

// Quando pedir: o nome a partir da 1ª ou da 2ª mensagem (ou nunca); o telefone sempre, só antes de agendar
// ou de chamar a equipe, ou nunca. No WhatsApp o número já vem, então nunca é pedido.
// O e-mail é diferente: é para o mail marketing, então por padrão nunca trava o atendimento — só pede, sem insistir
// nem bloquear. A empresa pode marcar "obrigatório" para ele também travar a agenda e a equipe, igual o telefone.
export type NameAt = "primeira" | "segunda" | "nunca";
export type PhoneAt = "sempre" | "agendar" | "nunca";
export type LeadSettings = { nameAt: NameAt; phoneAt: PhoneAt; emailEnabled: boolean; emailRequired: boolean };
export const DEFAULT_LEAD: LeadSettings = { nameAt: "segunda", phoneAt: "agendar", emailEnabled: true, emailRequired: false };
export function leadSettings(row: {
  lead_name_at?: string | null; lead_phone_at?: string | null; lead_email_enabled?: boolean | null; lead_email_required?: boolean | null;
} | null | undefined): LeadSettings {
  const nameAt = row?.lead_name_at, phoneAt = row?.lead_phone_at;
  return {
    nameAt: nameAt === "primeira" || nameAt === "segunda" || nameAt === "nunca" ? nameAt : DEFAULT_LEAD.nameAt,
    phoneAt: phoneAt === "sempre" || phoneAt === "agendar" || phoneAt === "nunca" ? phoneAt : DEFAULT_LEAD.phoneAt,
    emailEnabled: row?.lead_email_enabled ?? DEFAULT_LEAD.emailEnabled,
    emailRequired: row?.lead_email_required ?? DEFAULT_LEAD.emailRequired,
  };
}

// Nome que o canal dá quando não sabe quem é.
const PLACEHOLDERS = new Set(["visitante", "sem nome"]);
// Filtro do banco equivalente (lista de Contatos).
export const INCOMPLETE_FILTER = "name.is.null,name.eq.Visitante,phone.is.null";

// Palavras que nunca são nome: resposta solta como "sim", "quanto custa?" ou "prefiro não" não vira o nome do contato.
// Inclui expressões religiosas/motivacionais comuns em nome de perfil ("Filha de Deus 🙏", "Abençoada"), que
// também não devem ser aceitas como nome — nesses casos a Naya pergunta o nome de verdade.
const NOT_NAME = new Set(("oi ola opa sim nao ok okay blz beleza certo claro legal show top pode prefiro quero queria gostaria preciso qual quais quanto quando onde como porque " +
  "obrigado obrigada valeu bom boa dia tarde noite tudo bem agendar agenda marcar horario horarios preco precos valor valores servico servicos " +
  "nada ninguem ainda depois agora hoje amanha aqui la isso esse essa ai hein hum uhum entao tem voces vcs voce vc me meu minha eu sou teste " +
  "deus jesus cristo senhor espirito santo biblia salmo salmos oracao aleluia amem abencoado abencoada gloria messias").split(" "));
const LOWER = new Set(["da", "de", "do", "das", "dos", "e"]);
const titleCase = (s: string) => s.split(" ").map((w, i) => (i > 0 && LOWER.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(" ");

// Só letras (nunca emoji, número ou pontuação de frase), no máximo 4 palavras, nenhuma palavra da lista acima:
// vale tanto para o que o cliente escreve quanto para o nome de perfil que o canal traz (Telegram, WhatsApp).
// "Filha de Deus 🙏" e "🙏✝️" caem aqui e a Naya pergunta o nome de verdade.
export function looksLikeName(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const s = raw.replace(/[.!,;:)(]+$/g, "").replace(/\s+/g, " ").trim();
  if (s.length < 2 || s.length > 50 || !/^[\p{L}' -]+$/u.test(s)) return false;
  const parts = s.split(" ");
  if (parts.length > 4) return false;
  if (parts.some((w) => NOT_NAME.has(clean(w)))) return false;
  if (parts.filter((w) => !LOWER.has(w.toLowerCase())).some((w) => w.length < 2)) return false;
  return true;
}
export const hasRealName = (name: string | null | undefined) => !!name && !PLACEHOLDERS.has(clean(name)) && looksLikeName(name);
export const incompleteLead = (c: { name: string | null; phone: string | null }) => !hasRealName(c.name) || !c.phone;

function asName(raw: string): string | null {
  if (!looksLikeName(raw)) return null;
  return titleCase(raw.replace(/[.!,;:)(]+$/g, "").replace(/\s+/g, " ").trim());
}

// "meu nome é Carla", "me chamo Carla Souza", "aqui é a Carla", "pode me chamar de Ju" (em qualquer momento);
// e o nome sozinho ("Carla", "carla souza") só quando a Naya acabou de perguntar.
const INTRO = /(?:^|[\s,.!])(?:(?:o )?meu nome (?:é|e|eh)|me chamo|pode me chamar de|aqui (?:é|e|eh)(?: [oa])?|quem fala (?:é|e)(?: [oa])?|my name is|me llamo|mi nombre es)\s+([\p{L}' ]+)/iu;
const ASKED_ONLY = /^(?:(?:é|e|sou)(?: [oa])?|(?:oi|olá|ola)[,!]?(?: (?:é|e|sou)(?: [oa])?)?)\s+([\p{L}' ]+)$/iu;
export function nameFrom(text: string, asked: boolean): string | null {
  const t = text.trim();
  const intro = t.match(INTRO);
  if (intro) {
    // Só as palavras do nome: para no primeiro "e", "tudo bem" etc.
    const words = intro[1].trim().split(/\s+/);
    const cut = words.findIndex((w, i) => i > 0 && (NOT_NAME.has(clean(w)) || clean(w) === "e"));
    const n = asName(words.slice(0, cut > 0 ? cut : 3).join(" "));
    if (n) return n;
  }
  if (!asked) return null;
  // "Carla, quanto custa?": o nome vem antes da vírgula.
  const head = t.includes("?") ? (t.includes(",") ? t.split(",")[0] : "") : t;
  if (!head || head.includes("?")) return null;
  const only = head.match(ASKED_ONLY);
  return asName(only ? only[1] : head);
}

// Telefone brasileiro escrito na mensagem, já padronizado (55 + DDD + número).
export function phoneFrom(text: string): string | null {
  for (const m of text.match(/\+?\d[\d\s().-]{8,20}\d/g) ?? []) {
    const p = normalizeBrPhone(m);
    if (p) return p;
  }
  return null;
}
export function emailFrom(text: string): string | null {
  const m = text.match(/[^\s@<>(),;:]{1,64}@[^\s@<>(),;:]{1,190}\.[a-z]{2,24}/i);
  const e = m ? m[0].toLowerCase().replace(/[.]+$/, "") : null;
  return e && isValidEmail(e) ? e : null;
}
// E-mail que dá para usar: parte local sem pontos soltos ou repetidos, domínio com rótulos de letras/números/hífen (sem hífen nas pontas) e final com 2+ letras.
export function isValidEmail(e: string): boolean {
  const at = e.lastIndexOf("@");
  if (at < 1 || e.indexOf("@") !== at) return false;
  const local = e.slice(0, at), domain = e.slice(at + 1);
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/i.test(domain);
}
export const refusesPhone = (text: string) =>
  /^(nao|n|nop|nope|agora nao|nao quero|prefiro nao)$|\b(nao (quero|vou|posso|prefiro|gosto de) (passar|dar|informar|deixar)|prefiro nao|sem (telefone|whats\w*|numero|zap)|nao tenho (whats\w*|zap|telefone|celular))\b/.test(clean(text));
export const refusesEmail = (text: string) =>
  /^(nao|n|nop|nope|agora nao|nao quero|prefiro nao)$|\b(nao (quero|vou|posso|prefiro|gosto de) (passar|dar|informar|deixar)|prefiro nao|sem e ?mail|nao tenho e ?mail)\b/.test(clean(text));

// O que a Naya perguntou por último (guardado em "payload" da resposta) e a pergunta do cliente que ficou esperando.
export type LeadAsk = { ask: "nome" | "telefone" | "email"; pending: string };
export function readAsk(payload: unknown): LeadAsk | null {
  const p = payload as { ask?: unknown; pending?: unknown } | null;
  if (p?.ask !== "nome" && p?.ask !== "telefone" && p?.ask !== "email") return null;
  return { ask: p.ask, pending: typeof p.pending === "string" ? p.pending : "" };
}
// Quantas vezes pedir no total (a pergunta inicial + uma insistência), contando as vezes já perguntadas na conversa
// inteira, não só a pergunta atual: evita insistir de novo a cada novo pedido de agenda ou de equipe.
export const MAX_ASKS = 2; // depois disso, segue o atendimento (o contato fica com "cadastro incompleto")

export const ASK_NAME = "Antes de continuar, como posso te chamar? 😊";
export const ASK_NAME_AGAIN = "Desculpe, não entendi seu nome. Como posso te chamar?";
// O nome vem antes do telefone: para agendar ou chamar a equipe, a Naya só pede o WhatsApp depois de saber com quem fala.
export const askNameFor = (why: "agendar" | "equipe") => why === "agendar"
  ? "Antes de te mostrar os horários, como posso te chamar? 😊"
  : "Claro! Antes de chamar a equipe, como posso te chamar? 😊";
export const askPhone = (why: "agendar" | "equipe" | "cadastro") => why === "agendar"
  ? "Para eu te confirmar o horário, me passa seu WhatsApp com DDD? 📱 (Ex.: 11 98765-4321)"
  : why === "equipe"
    ? "Claro! Para a equipe conseguir te retornar, me passa seu WhatsApp com DDD? 📱 (Ex.: 11 98765-4321)"
    : "Para a gente continuar em contato, me passa seu WhatsApp com DDD? 📱 (Ex.: 11 98765-4321)";
export const ASK_PHONE_AGAIN = "Não consegui entender o número. Pode mandar o WhatsApp com DDD? (Ex.: 11 98765-4321)";
export const PHONE_REFUSED = "Tudo bem! Sem o seu WhatsApp eu não consigo agendar nem chamar a equipe, mas sigo tirando suas dúvidas por aqui. 😊";
export const greetName = (name: string) => `Prazer, ${name.split(" ")[0]}! 😊`;
export const PHONE_THANKS = "Anotado, obrigada! 😊";

// E-mail para o mail marketing: pedido do mesmo jeito que o telefone (mesmo texto por trás, "why"), mas só trava
// a agenda e a equipe se a empresa marcar como obrigatório em Configurações — senão é só um pedido gentil.
export const askEmail = (why: "agendar" | "equipe" | "cadastro") => why === "agendar"
  ? "Antes de te mostrar os horários, qual é o seu e-mail?"
  : why === "equipe"
    ? "Claro! E qual é o seu e-mail, para a equipe também poder falar com você por lá?"
    : "Você pode deixar seu e-mail também? A gente usa para avisar sobre novidades e promoções.";
// --- Pedido de e-mail cedo na conversa (contato sem e-mail cadastrado) ----------------------------------------------------------------------------------
// Mensagem única: chama o contato pelo nome, pede o e-mail e explica que ele precisa ser válido para o atendimento seguir. A empresa pode personalizar o texto
// (Configurações → Conversas → Respostas automáticas); sem personalização vale o padrão abaixo, que não precisa estar gravado em lugar nenhum.
export const EMAIL_REQUEST_DEFAULT_TEXT = `Olá, {primeiro_nome}! 😊

Para continuar o seu atendimento, preciso do seu e-mail. Ele precisa ser um e-mail válido (por exemplo, nome@gmail.com): sem ele eu não consigo seguir por aqui.

Qual é o seu e-mail?`;
export const EMAIL_REQUEST_MAX_CHARS = 600;
export const EMAIL_REQUEST_VARS: Record<string, { label: string; example: string }> = {
  primeiro_nome: { label: "Primeiro nome do cliente", example: "Carla" },
  nome: { label: "Nome completo do cliente", example: "Carla Mendes" },
  empresa: { label: "Nome da empresa", example: "Studio Exemplo" },
};
export const resolveEmailRequestText = (stored: unknown): string => {
  const t = typeof stored === "string" ? stored.trim() : "";
  return t || EMAIL_REQUEST_DEFAULT_TEXT;
};
// null = pode salvar; string = motivo da recusa (variável que não existe ou chaves duplas sairiam literais para o cliente).
export function emailRequestTextError(text: string): string | null {
  const t = text.trim();
  if (!t) return "Escreva o texto da mensagem.";
  if (t.length > EMAIL_REQUEST_MAX_CHARS) return `A mensagem tem ${t.length} caracteres; o máximo é ${EMAIL_REQUEST_MAX_CHARS}.`;
  if (/\{\{|\}\}/.test(t)) return "Use uma chave de cada lado, como {primeiro_nome}, e não duas ({{ }}).";
  const unknown = [...new Set([...t.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).filter((k) => !EMAIL_REQUEST_VARS[k]))];
  if (unknown.length) return `Esta informação não existe: ${unknown.map((k) => `{${k}}`).join(", ")}. Use: ${Object.keys(EMAIL_REQUEST_VARS).map((k) => `{${k}}`).join(", ")}.`;
  if (/[{}]/.test(t.replace(/\{[a-z_]+\}/g, ""))) return "Há uma chave { ou } solta no texto. Para inserir uma informação use, por exemplo, {primeiro_nome}.";
  if (!/e-?mail/i.test(t)) return "A mensagem precisa pedir o e-mail do cliente.";
  return null;
}
// Sem nome conhecido, o nome some junto com a vírgula que o antecede ("Olá, {primeiro_nome}!" vira "Olá!").
export function renderEmailRequest(text: string, who: { name: string | null; company: string }): string {
  const name = who.name?.trim() || "";
  const first = name.split(/\s+/)[0] ?? "";
  const vars: Record<string, string> = { primeiro_nome: first, nome: name, empresa: who.company };
  return text
    .replace(/,?[ \t]*\{(primeiro_nome|nome)\}/g, (whole, k: string) => (vars[k] ? whole.replace(/\{[a-z_]+\}/, vars[k]) : ""))
    .replace(/\{([a-z_]+)\}/g, (whole, k: string) => vars[k] ?? whole)
    .replace(/[ \t]+([!?.,])/g, "$1");
}
export const EMAIL_REQUEST_MAX_ASKS = 4; // pedidos de e-mail (o inicial + 3 insistências); depois a conversa vai para a equipe
export const EMAIL_REQUEST_HANDOFF = "Não consegui validar o seu e-mail por aqui, então vou chamar alguém da equipe para continuar o seu atendimento. Já já respondemos! 😊";
export const emailRequestHandoffSummary = (pending: string) =>
  `⚠️ O contato não informou um e-mail válido depois de ${EMAIL_REQUEST_MAX_ASKS} pedidos.${pending.trim() ? ` A pergunta dele era: “${pending.trim().slice(0, 300)}”.` : ""} Continue o atendimento pelo painel.`;
export const EMAIL_REQUEST_AGAIN = "Não consegui identificar um e-mail válido na sua mensagem. Para continuar o atendimento eu preciso de um e-mail no formato nome@exemplo.com. Pode me enviar? 😊";
export const EMAIL_REQUEST_REFUSED = "Entendo! Mas sem um e-mail válido eu não consigo continuar o atendimento por aqui. Quando puder, é só me enviar o seu e-mail (no formato nome@exemplo.com) que eu sigo com você. 😊";

export const ASK_EMAIL_AGAIN = "Não consegui entender o e-mail. Pode mandar de novo?";
export const EMAIL_REFUSED = "Tudo bem! Sem o e-mail eu não consigo agendar nem chamar a equipe, mas sigo tirando suas dúvidas por aqui. 😊";
export const EMAIL_THANKS = "Anotado! 😊";

// Pedido que exige nome e telefone (e e-mail, se a empresa marcou como obrigatório) antes de continuar:
// agendar ou falar com uma pessoa (a passagem para a equipe por falta de resposta não exige, para não travar
// quem só ficou sem resposta).
export function needsLeadFor(r: { source?: string; handoff?: boolean; unanswered?: boolean }): "agendar" | "equipe" | null {
  if (r.source === "Agenda") return "agendar";
  if (r.handoff && !r.unanswered) return "equipe";
  return null;
}

// Conversa aberta por nós (a primeira mensagem é de saída: máquina, equipe ou Naya): quem responde não é um lead chegando, então a Naya
// não faz os pedidos de nome, telefone e e-mail por conta própria nessa conversa. O que o contato disser por vontade própria continua sendo guardado.
export function startedByUs(first: { direction?: string | null } | null | undefined): boolean {
  return first?.direction === "out";
}

// A última mensagem enviada ao contato foi iniciativa nossa (máquina ou equipe), não resposta da Naya a uma pergunta dele? Então a resposta dele ("obrigado") não é um lead novo.
export function lastOutIsOurInitiative(last: { author?: string | null } | null | undefined): boolean {
  return last?.author === "sistema" || last?.author === "equipe";
}

// Telefone só se pede fora do WhatsApp: no WhatsApp o contato já escreve do próprio número.
export function phoneAskAllowed(channelKind: string): boolean {
  return !channelKind.startsWith("whatsapp");
}

// Nota para a IA quando o contato responde a uma mensagem que a academia mandou por iniciativa própria.
const ORIGEM_TEXT: Record<string, string> = {
  aniversario: "uma mensagem de feliz aniversário",
  ativos_sem_passagem: "uma mensagem perguntando se está tudo bem, porque ele não aparece na academia há alguns dias",
  falta: "uma mensagem sobre uma falta dele no agendamento",
  falta_deteccao: "uma mensagem sobre uma falta dele no agendamento",
  reativacao: "uma mensagem para retomar o contato",
  lead_sem_agendamento: "uma mensagem para retomar a conversa",
  cobranca_evo: "um aviso de cobrança",
  nps: "uma pesquisa de satisfação",
  confirmacao: "uma confirmação de agendamento",
  lembrete: "um lembrete de agendamento",
  radar: "uma mensagem sugerida pelo Radar e enviada pela equipe",
  equipe: "uma mensagem da equipe",
};
export function ourInitiativeNote(last: { author?: string | null; payload?: { origem?: unknown } | null } | null | undefined): string | null {
  if (!lastOutIsOurInitiative(last)) return null;
  const o = typeof last?.payload?.origem === "string" ? last.payload.origem : last?.author === "equipe" ? "equipe" : "";
  const what = ORIGEM_TEXT[o] ?? "uma mensagem automática da empresa";
  return `A última mensagem que a empresa enviou a este cliente foi ${what}, mandada por iniciativa da empresa (ele não perguntou nada antes). Se ele só agradeceu ou comentou, responda curto, caloroso e humano, sem vender nada e sem pedir dados. Se ele fizer uma pergunta, responda normalmente.`;
}

// Serviços citados na mensagem → etiqueta "interesse: <serviço>". Vale o serviço com mais palavras em comum,
// com pelo menos metade das palavras do nome e uma palavra longa ("pele" sozinha não decide entre dois serviços).
const SMALL = new Set(["de", "da", "do", "das", "dos", "com", "para", "sem", "e", "a", "o", "em"]);
const stem = (w: string) => (w.length > 5 ? w.slice(0, 5) : w);
export function interestsIn(text: string, offerings: string[]): string[] {
  const msg = clean(text).split(" ");
  const scored = offerings.map((name) => {
    const ws = clean(name).split(" ").filter((w) => w.length > 2 && !SMALL.has(w));
    const hit = ws.filter((w) => msg.some((m) => m === w || (m.length > 3 && stem(m) === stem(w))));
    return { name, n: hit.length, ok: ws.length > 0 && hit.length / ws.length >= 0.5 && hit.some((w) => w.length >= 5) };
  }).filter((s) => s.ok);
  const top = Math.max(0, ...scored.map((s) => s.n));
  const best = scored.filter((s) => s.n === top).map((s) => s.name);
  return best.length <= 2 ? best : [];
}
// Mesmo formato das etiquetas do painel: minúsculas e no máximo 30 letras, 20 por contato.
export const interestTag = (offering: string) => `interesse: ${offering.trim().toLowerCase()}`.slice(0, 30);
export function withTags(current: string[], add: string[]) {
  const next = [...new Set([...current, ...add])].slice(0, 20);
  return next.length === current.length ? null : next;
}
