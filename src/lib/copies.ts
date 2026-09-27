// Legendas e copys (sem IA, sem custo): o sistema escreve 3 versões a partir do objetivo, do canal,
// do serviço escolhido e do que está no Cérebro (nome da empresa, da atendente, endereço, promoção).

export const OBJECTIVES = {
  promocao: "Promoção",
  novidade: "Novidade ou lançamento",
  agenda: "Horários disponíveis",
  depoimento: "Depoimento de cliente",
  dica: "Dica ou cuidado",
  indicacao: "Indique e ganhe",
  reativacao: "Chamar quem sumiu",
  data: "Data comemorativa",
} as const;
export type Objective = keyof typeof OBJECTIVES;

export const CHANNELS = {
  instagram: { label: "Instagram (feed)", max: 2200 },
  stories: { label: "Stories / Reels", max: 250 },
  whatsapp: { label: "WhatsApp (mensagem)", max: 700 },
  status: { label: "Status do WhatsApp", max: 250 },
  facebook: { label: "Facebook", max: 2200 },
  google: { label: "Google Meu Negócio", max: 1500 },
} as const;
export type Channel = keyof typeof CHANNELS;

export const TONES = { acolhedor: "Acolhedor", profissional: "Profissional", animado: "Animado" } as const;
export type Tone = keyof typeof TONES;

export type CopyInput = {
  objective: Objective; channel: Channel; tone: Tone;
  service?: { name: string; price: number | null; promoPrice: number | null; promoUntil: string | null; duration: number | null } | null;
  details?: string; // preço, data, frase do cliente...
};
export type CopyContext = { company: string; assistant: string; address?: string | null; city?: string | null; whatsapp?: string | null };

const brl = (n: number) => `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: n % 1 ? 2 : 0 })}`;
const until = (d: string | null) => (d ? ` até ${d.split("-").reverse().slice(0, 2).join("/")}` : "");
const hashtag = (s: string) => `#${s.normalize("NFD").replace(/[^\w]/g, "").toLowerCase()}`;

export function generateCopies(input: CopyInput, ctx: CopyContext): string[] {
  const s = input.service ?? null;
  const svc = s?.name ?? "nossos serviços";
  const price = s?.promoPrice !== null && s?.promoPrice !== undefined && s?.price ? `de ${brl(s.price)} por ${brl(s.promoPrice)}${until(s.promoUntil)}` : s?.price ? brl(s.price) : "";
  const extra = input.details?.trim() ? ` ${input.details.trim().replace(/[.!]*$/, ".")}` : "";
  const warm = input.tone === "acolhedor", pro = input.tone === "profissional";
  const e = (emoji: string) => (pro ? "" : ` ${emoji}`);
  const where = ctx.address ? `📍 ${ctx.address}${ctx.city ? `, ${ctx.city.split(",")[0]}` : ""}` : "";
  const cta = input.channel === "whatsapp" ? "Quer que eu veja um horário para você? É só responder aqui" : input.channel === "google" ? `Agende pelo WhatsApp${ctx.whatsapp ? ` ${ctx.whatsapp}` : ""}` : "Agende pelo link da bio ou pelo WhatsApp";
  const hi = input.channel === "whatsapp" ? "Oi, {primeiro_nome}! " : "";

  const bodies: Record<Objective, string[]> = {
    promocao: [
      `${hi}${warm ? "Um cuidado especial para você" : "Promoção no ar"}${e("✨")}: ${svc}${price ? ` ${price}` : ""}.${extra}`,
      `${hi}Tá esperando o quê? ${svc}${price ? ` sai ${price}` : " com condição especial"}${e("💜")}.${extra}`,
      `${hi}${pro ? "Condição especial" : "Aproveite"}: ${svc}${price ? ` por ${s?.promoPrice ? brl(s.promoPrice) : price}` : ""}, só por pouco tempo.${extra}`,
    ],
    novidade: [
      `${hi}Novidade na ${ctx.company}${e("🎉")}: ${svc}.${extra}`,
      `${hi}Chegou ${svc} na ${ctx.company}! ${pro ? "Conheça os detalhes." : "Vem conhecer?"}${extra}`,
      `${hi}A gente preparou algo novo para você: ${svc}${s?.duration ? ` (${s.duration} min)` : ""}.${extra}`,
    ],
    agenda: [
      `${hi}Ainda temos horários ${pro ? "disponíveis" : "livres"} esta semana para ${svc}${e("📅")}.${extra}`,
      `${hi}Sua agenda, do seu jeito: escolha o melhor horário para ${svc}.${extra}`,
      `${hi}Últimos horários da semana para ${svc}! ${warm ? "Separamos um cantinho para você." : ""}${extra}`.trim(),
    ],
    depoimento: [
      `${hi}Quem vem, volta${e("💜")}${extra || " “Amei o atendimento!”"}`,
      `${hi}Nada melhor do que ouvir de quem já veio:${extra || " “Equipe maravilhosa, voltarei com certeza.”"}`,
      `${hi}Obrigada pela confiança!${extra || " Cada avaliação nossa é um carinho que recebemos."}`,
    ],
    dica: [
      `${hi}Dica da ${ctx.assistant}${e("💡")}:${extra || ` depois de ${svc}, capriche na hidratação e no protetor solar.`}`,
      `${hi}Você sabia?${extra || ` ${svc} rende mais com os cuidados certos em casa.`}`,
      `${hi}Pequenos cuidados, grandes resultados.${extra || ` Pergunte para a gente como aproveitar melhor ${svc}.`}`,
    ],
    indicacao: [
      `${hi}Indique um amigo para a ${ctx.company}: ele ganha um presente e você também${e("🎁")}.${extra}`,
      `${hi}Amigo de cliente é nosso amigo! Peça seu link de indicação e ganhe a cada amigo atendido.${extra}`,
      `${hi}Compartilhe o que você gosta: indique a ${ctx.company} e ganhe${e("💜")}.${extra}`,
    ],
    reativacao: [
      `${hi}Sentimos sua falta${e("💜")}! Que tal voltar para ${svc} esta semana?${extra}`,
      `${hi}Faz tempo que a gente não se vê. Separamos um horário especial para você.${extra}`,
      `${hi}Volta pra gente? ${svc}${price ? ` ${price}` : ""} com a mesma equipe que você já conhece.${extra}`,
    ],
    data: [
      `${hi}${extra.trim() || "Data especial"} na ${ctx.company}${e("🎉")}: ${svc}${price ? ` ${price}` : " com condição especial"}.`,
      `${hi}Celebre com a gente! ${svc}${price ? ` ${price}` : ""}.${extra}`,
      `${hi}Um presente para você (ou para quem você ama): ${svc}${price ? ` ${price}` : ""}.${extra}`,
    ],
  };

  const tags = [hashtag(ctx.company), s ? hashtag(s.name) : null, ctx.city ? hashtag(ctx.city.split(",")[0]) : null].filter((x): x is string => !!x && x.length > 1).slice(0, 4);
  const max = CHANNELS[input.channel].max;
  return bodies[input.objective].map((b) => {
    const text = input.channel === "instagram" || input.channel === "facebook"
      ? `${b}\n\n👉 ${cta}${where ? `\n${where}` : ""}${input.channel === "instagram" ? `\n\n${tags.join(" ")}` : ""}`
      : input.channel === "whatsapp" ? `${b}\n\n${cta}${e("😊")}`
      : input.channel === "google" ? `${b} ${cta}.${where ? ` ${where.replace("📍 ", "")}` : ""}`
      : `${b} 👉 ${cta}`;
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  });
}
