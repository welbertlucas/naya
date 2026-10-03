// Regras do NPS usadas nas telas: classificação e o texto sugerido para responder quem avaliou.

export const npsCategory = (s: number) => (s >= 9 ? "promotor" : s >= 7 ? "passivo" : "detrator");

// Texto inicial da resposta. O atendente edita antes de enviar.
export function suggestedReply({ score, name, company, attendant }: { score: number; name: string | null; company: string; attendant: string | null }) {
  const first = name?.trim().split(/\s+/)[0] ?? "";
  const hi = first ? `Oi, ${first}!` : "Oi!";
  const me = attendant ? ` Aqui é ${attendant}, da ${company}.` : ` Aqui é da ${company}.`;
  const cat = npsCategory(score);
  if (cat === "promotor") return `${hi}${me} Muito obrigado pela nota ${score}! Ficamos muito felizes. Se puder, conte para um amigo que também vai gostar de conhecer a gente.`;
  if (cat === "passivo") return `${hi}${me} Obrigado por avaliar com nota ${score}. O que faltou para ser 10? Sua resposta ajuda a gente a melhorar.`;
  return `${hi}${me} Obrigado por avaliar. Sinto muito que a experiência não foi boa. Pode me contar o que aconteceu? Quero resolver isso pessoalmente.`;
}

// Telefone para abrir no WhatsApp: só dígitos, com DDI 55 quando vier sem.
export function whatsappNumber(raw: string | null | undefined) {
  const d = (raw ?? "").replace(/\D/g, "");
  if (d.length < 10 || d.length > 13) return null;
  return d.length <= 11 ? `55${d}` : d;
}

// Como a equipe pode responder a quem avaliou, canal por canal. Os canais NÃO funcionam igual:
// - Canal da conversa (WhatsApp, Telegram, chat do site): sai direto pela API, mas só se já existe conversa conectada.
//   No WhatsApp, texto livre só vale até 24h depois da última mensagem do cliente (regra da Meta); depois disso a API
//   recusaria, e a Naya ainda não envia modelo aprovado.
// - WhatsApp "manual": abre o WhatsApp da própria pessoa (wa.me) com a mensagem pronta e registra o retorno. Não depende
//   de conversa nem de janela, só do telefone do cliente. Quem aperta "enviar" é a pessoa, não a Naya.
// - E-mail: abre o programa de e-mail da pessoa (a Naya ainda não envia e-mail; chega na C.2 das Máquinas).
export type ReplyOptions = {
  direct: { kind: string; viaWhatsapp: boolean } | null; // envio direto pela conversa existente
  whatsappManual: { number: string } | null; // abrir o WhatsApp do atendente
  email: boolean;
  note: string | null; // por que o envio direto pelo WhatsApp não está disponível, quando for o caso
};
export function replyOptions(f: {
  convKind: string | null; convConnected: boolean; lastInboundAt: string | null; phone: string | null; optOut: boolean; now: Date;
}): ReplyOptions {
  const number = whatsappNumber(f.phone);
  const windowOpen = !!f.lastInboundAt && f.now.getTime() - new Date(f.lastInboundAt).getTime() < 24 * 60 * 60 * 1000;
  let direct: ReplyOptions["direct"] = null;
  let note: string | null = null;
  if (!f.optOut && f.convKind && f.convConnected) {
    if (f.convKind !== "whatsapp") direct = { kind: f.convKind, viaWhatsapp: false };
    else if (windowOpen) direct = { kind: "whatsapp", viaWhatsapp: true };
    else note = "Já passaram 24h desde a última mensagem do cliente: o WhatsApp só deixa a Naya enviar texto livre dentro desse prazo. Use “WhatsApp pelo seu aparelho” ou o e-mail.";
  }
  return { direct, whatsappManual: !f.optOut && number && !(direct?.viaWhatsapp) ? { number } : null, email: true, note };
}

export const REPLY_CHANNEL_LABEL: Record<string, string> = {
  email: "por e-mail", whatsapp_manual: "pelo WhatsApp (aparelho da equipe)", fila: "pelo canal da conversa", painel: "pelo canal da conversa", whatsapp: "pelo WhatsApp",
};
