// Criador de artes (como no Motriz): formatos, onde a arte vai ser usada, modelos visuais e o conteúdo editável.

export const FORMATS = {
  feed: { label: "Feed 4:5", w: 1080, h: 1350, hint: "Instagram e Facebook" },
  quadrado: { label: "Quadrado", w: 1080, h: 1080, hint: "Feed e campanha de WhatsApp" },
  stories: { label: "Stories e status", w: 1080, h: 1920, hint: "Stories, Reels e status do WhatsApp" },
  paisagem: { label: "Paisagem", w: 1200, h: 630, hint: "Facebook, Google e link" },
} as const;
export type FormatKey = keyof typeof FORMATS;

export const PLACEMENTS = {
  instagram_feed: { label: "Instagram (feed)", format: "feed", caption: "instagram" },
  instagram_stories: { label: "Instagram Stories / Reels", format: "stories", caption: "stories" },
  facebook: { label: "Facebook", format: "feed", caption: "facebook" },
  whatsapp_campanha: { label: "Campanha de WhatsApp", format: "quadrado", caption: "whatsapp" },
  whatsapp_status: { label: "Status do WhatsApp", format: "stories", caption: "status" },
  google: { label: "Google Meu Negócio", format: "paisagem", caption: "google" },
} as const satisfies Record<string, { label: string; format: FormatKey; caption: string }>;
export type PlacementKey = keyof typeof PLACEMENTS;
export const CAPTION_LABELS: Record<string, string> = {
  instagram: "Instagram (feed)", stories: "Stories / Reels", facebook: "Facebook", whatsapp: "Mensagem da campanha de WhatsApp", status: "Status do WhatsApp", google: "Google Meu Negócio",
};

export const TEMPLATES = {
  foto: { label: "Foto + cartão", text: "Foto grande em cima e o texto num cartão." },
  destaque: { label: "Destaque", text: "Fundo na cor da marca, título grande e preço em evidência." },
  gradiente: { label: "Gradiente", text: "Degradê das cores da marca com a foto em círculo." },
  minimal: { label: "Minimalista", text: "Fundo claro, título elegante e poucos elementos." },
  depoimento: { label: "Depoimento", text: "Frase de um cliente com as estrelas." },
  fundo: { label: "Foto de fundo", text: "A foto ocupa a arte inteira e o texto vai por cima, sobre um escurecido ajustável." },
} as const;
export type TemplateKey = keyof typeof TEMPLATES;
// Toda arte nova usa o visual "Foto de fundo" (sem foto, o fundo é o degradê da marca). Os demais ficam só para artes antigas.
export const DEFAULT_TEMPLATE: TemplateKey = "fundo";

export type ArtContent = {
  badge: string; headline: string; subheadline: string; body: string;
  price: string; oldPrice: string; cta: string; footer: string;
  photo: string | null; // caminho na pasta da marca (ou endereço público)
  photoShade: number; // quanto escurecer a foto de fundo (0–85, só no modelo "Foto de fundo")
  photoFocus: { x: number; y: number }; // ponto da foto que não pode ser cortado (0–100, % da largura e da altura)
  showLogo: boolean; showContacts: boolean;
};
export const EMPTY_CONTENT: ArtContent = { badge: "", headline: "", subheadline: "", body: "", price: "", oldPrice: "", cta: "", footer: "", photo: null, photoShade: 50, photoFocus: { x: 50, y: 50 }, showLogo: true, showContacts: true };

// Atalhos de pedido.
export const PRESETS = [
  { key: "promocao", label: "Promoção", prompt: "Promoção de [serviço] por R$ [valor] até [data]. Chamada para agendar pelo WhatsApp." },
  { key: "indicacao", label: "Indique e ganhe", prompt: "Indique um amigo: quem indica ganha [recompensa] e o amigo ganha [presente]. Peça o seu link pelo WhatsApp." },
  { key: "novidade", label: "Novidade", prompt: "Lançamento de [novo serviço ou produto]: o que é e para quem é." },
  { key: "depoimento", label: "Depoimento", prompt: "Depoimento de cliente: \"[frase]\" — [nome]." },
  { key: "dica", label: "Dica", prompt: "Dica rápida sobre [tema], com chamada para agendar." },
  { key: "aviso", label: "Aviso", prompt: "Aviso: [horário especial / feriado / mudança]." },
  { key: "data", label: "Data comemorativa", prompt: "Post para [Dia das Mães / Black Friday / Natal] com uma condição especial." },
] as const;

// Conteúdo da prévia no endereço (base64url), para desenhar sem salvar.
export const encodeArt = (x: { content: ArtContent; template: string }) =>
  typeof window === "undefined" ? Buffer.from(JSON.stringify(x)).toString("base64url") : btoa(unescape(encodeURIComponent(JSON.stringify(x)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : 50);
function cleanFocus(v: unknown) {
  const f = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { x: pct(f.x), y: pct(f.y) };
}
const clip = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
export function cleanContent(v: unknown): ArtContent {
  const c = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    badge: clip(c.badge, 40), headline: clip(c.headline, 120), subheadline: clip(c.subheadline, 160), body: clip(c.body, 300),
    price: clip(c.price, 30), oldPrice: clip(c.oldPrice, 30), cta: clip(c.cta, 60), footer: clip(c.footer, 120),
    photo: typeof c.photo === "string" && c.photo ? c.photo.slice(0, 400) : null,
    photoShade: typeof c.photoShade === "number" && Number.isFinite(c.photoShade) ? Math.min(85, Math.max(0, Math.round(c.photoShade))) : 50,
    photoFocus: cleanFocus(c.photoFocus),
    showLogo: c.showLogo !== false, showContacts: c.showContacts !== false,
  };
}
export const isTemplate = (t: unknown): t is TemplateKey => typeof t === "string" && t in TEMPLATES;
export const isFormat = (f: unknown): f is FormatKey => typeof f === "string" && f in FORMATS;

// Meus modelos: campos de texto que podem mudar a cada uso do modelo (a foto, o logo e os contatos ficam fixos).
export const VARIABLE_FIELDS = {
  badge: "Selo", headline: "Título", subheadline: "Subtítulo", body: "Texto de apoio", price: "Preço", oldPrice: "Preço antigo", cta: "Chamada (botão)", footer: "Rodapé",
} as const;
export type VariableKey = keyof typeof VARIABLE_FIELDS;
export const isVariable = (k: unknown): k is VariableKey => typeof k === "string" && k in VARIABLE_FIELDS;

// Modelos prontos da Naya (aparecem em "Meus modelos"). Ficam no código, sem banco: a empresa usa, troca os textos e,
// se quiser, anexa uma foto de fundo no lugar do degradê da marca. Os campos de "variables" são os que a pessoa preenche.
export type OfficialModel = { id: string; name: string; text: string; content: Partial<ArtContent>; variables: VariableKey[] };
export const OFFICIAL_MODELS: OfficialModel[] = [
  { id: "n-promocao", name: "Promoção", text: "Serviço ou produto com preço em destaque.", variables: ["badge", "headline", "subheadline", "price", "oldPrice", "cta"],
    content: { badge: "Promoção", headline: "Limpeza de pele profunda", subheadline: "Só até sexta-feira · vagas limitadas", price: "R$ 149", oldPrice: "R$ 220", cta: "Agende pelo WhatsApp" } },
  { id: "n-aviso", name: "Aviso", text: "Feriado, horário especial ou mudança.", variables: ["badge", "headline", "subheadline"],
    content: { badge: "Aviso", headline: "Não vamos atender na segunda-feira", subheadline: "Voltamos normalmente na terça, a partir das 8h." } },
  { id: "n-horario", name: "Aula ou horário", text: "Aula, turma ou horário de atendimento.", variables: ["badge", "headline", "subheadline", "body", "cta"],
    content: { badge: "Aula experimental", headline: "Aula de Pilates", subheadline: "Terças e quintas · 18h", body: "Vagas limitadas. Venha conhecer!", cta: "Reserve seu lugar" } },
  { id: "n-aniversario", name: "Aniversário", text: "Parabéns ao cliente, com um presente.", variables: ["badge", "headline", "subheadline", "cta"],
    content: { badge: "Parabéns!", headline: "Feliz aniversário, Maria!", subheadline: "Hoje o presente é nosso: 10% de desconto durante todo o mês do seu aniversário.", cta: "Aproveite pelo WhatsApp" } },
  { id: "n-novidade", name: "Novidade", text: "Lançamento de serviço ou produto.", variables: ["badge", "headline", "subheadline", "cta"],
    content: { badge: "Novidade", headline: "Chegou a massagem relaxante com pedras quentes", subheadline: "Conheça e agende a sua experiência.", cta: "Quero conhecer" } },
  { id: "n-indicacao", name: "Indique e ganhe", text: "Programa de indicação.", variables: ["badge", "headline", "subheadline", "cta"],
    content: { badge: "Indique e ganhe", headline: "Indique uma amiga e ganhe 20% de desconto", subheadline: "Ela também ganha um presente na primeira visita.", cta: "Peça o seu link" } },
  { id: "n-depoimento", name: "Depoimento", text: "Frase de um cliente satisfeito.", variables: ["badge", "headline", "subheadline"],
    content: { badge: "Depoimento", headline: "“Atendimento incrível, saí renovada!”", subheadline: "Maria Souza, cliente" } },
  { id: "n-dica", name: "Dica", text: "Dica rápida com chamada para agendar.", variables: ["badge", "headline", "subheadline", "cta"],
    content: { badge: "Dica da semana", headline: "Hidrate a pele todos os dias", subheadline: "Beber água e usar protetor solar fazem toda a diferença.", cta: "Agende uma avaliação" } },
  { id: "n-data", name: "Data comemorativa", text: "Dia das Mães, Black Friday, Natal…", variables: ["badge", "headline", "subheadline", "cta"],
    content: { badge: "Dia das Mães", headline: "Presenteie quem você mais ama", subheadline: "Vale-presente e condições especiais até domingo.", cta: "Garanta o seu" } },
];
export const officialModel = (id: string) => OFFICIAL_MODELS.find((m) => m.id === id);
