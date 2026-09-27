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
