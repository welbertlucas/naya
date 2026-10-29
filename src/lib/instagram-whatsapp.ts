// Instagram leva para o WhatsApp (decisão do dono, 29/10/2026): no Instagram a Naya tira dúvidas e, quando o cliente quer falar com a
// equipe (ou marcar horário, que hoje é a equipe quem combina), em vez de pedir o telefone ela manda o link do WhatsApp do negócio.
// Quem escreve no WhatsApp vira "primeiro contato" por lá e a conversa segue nesse canal. Sem WhatsApp conectado, o Instagram segue
// como antes (pede o telefone e passa para a equipe). Regras puras, sem banco, para poder testar; quem lê os canais é instagram-whatsapp-data.ts.

// Só dígitos de um número exibido ("+55 11 98765-4321" → "5511987654321"); 8 a 15 dígitos (padrão internacional), senão null.
export function whatsappDigits(display: string | null | undefined): string | null {
  const d = (display ?? "").replace(/\D/g, "");
  return /^\d{8,15}$/.test(d) ? d : null;
}
export const whatsappLink = (digits: string) => `https://wa.me/${digits}`;

// O link vale quando a conversa é no Instagram e a resposta decidida pediria a equipe (pedido do cliente, não a passagem por falta de resposta).
export function instagramToWhatsapp(channelKind: string, r: { handoff?: boolean; unanswered?: boolean }): boolean {
  return channelKind === "instagram" && !!r.handoff && !r.unanswered;
}

export const instagramToWhatsappText = (link: string) =>
  `Para falar com a nossa equipe, é só chamar no WhatsApp: ${link} 📱\n\nPor aqui eu sigo tirando suas dúvidas. 😊`;
