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
// - WhatsApp: a resposta é escrita DENTRO da Naya (a conversa com o cliente abre em Conversas, com o texto pronto).
//   Se o cliente nunca falou pelo WhatsApp, a Naya cria a conversa a partir do telefone do cadastro. A Meta só entrega
//   texto livre até 24h depois da última mensagem do cliente (a Naya ainda não envia modelo aprovado): fora desse
//   prazo a mensagem pode falhar, e a tela avisa antes.
// - Telegram / chat do site: envio direto pela conversa existente, sem sair da tela.
// - E-mail: abre o programa de e-mail da pessoa. A Naya ainda não envia e-mail (chega na C.2 das Máquinas).
export type ReplyOptions = {
  direct: { kind: string } | null; // envio direto pela conversa existente (Telegram, chat do site)
  whatsapp: { windowOpen: boolean } | null; // abrir/criar a conversa de WhatsApp em Conversas
  email: boolean;
};
export function replyOptions(f: {
  convKind: string | null; convConnected: boolean; lastInboundAt: string | null; phone: string | null; optOut: boolean;
  whatsappChannelReady: boolean; now: Date;
}): ReplyOptions {
  const windowOpen = !!f.lastInboundAt && f.now.getTime() - new Date(f.lastInboundAt).getTime() < 24 * 60 * 60 * 1000;
  const direct = !f.optOut && f.convKind && f.convKind !== "whatsapp" && f.convConnected ? { kind: f.convKind } : null;
  const hasWhatsappPath = f.convKind === "whatsapp" || !!whatsappNumber(f.phone);
  return { direct, whatsapp: !f.optOut && f.whatsappChannelReady && hasWhatsappPath ? { windowOpen } : null, email: true };
}

export const REPLY_CHANNEL_LABEL: Record<string, string> = {
  email: "por e-mail", whatsapp_manual: "pelo WhatsApp", fila: "pelo canal da conversa", painel: "pelo canal da conversa", whatsapp: "pelo WhatsApp",
};
