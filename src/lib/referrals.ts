// Indicações (como no Motriz, sem vendas): tipos de recompensa, quando ela é liberada, códigos e o convite padrão.

export const REWARD_TYPES = {
  desconto_pct: { label: "Desconto (%)", unit: "%" },
  desconto_valor: { label: "Desconto (R$)", unit: "R$" },
  credito: { label: "Crédito para usar (R$)", unit: "R$" },
  servico: { label: "Serviço grátis", unit: "" },
  brinde: { label: "Brinde", unit: "" },
  pontos: { label: "Pontos", unit: "pts" },
} as const;
export type RewardType = keyof typeof REWARD_TYPES;
export const FRIEND_TYPES: RewardType[] = ["desconto_pct", "desconto_valor", "servico", "brinde"];

export const TRIGGERS = {
  compareceu: "Quando o indicado for atendido (comparecer)",
  agendou: "Quando o indicado agendar",
} as const;

export const STATUS = {
  lead: { label: "Chegou", className: "bg-accent-soft text-accent-ink" },
  agendou: { label: "Agendou", className: "bg-warn-soft text-warn" },
  compareceu: { label: "Compareceu", className: "bg-ok-soft text-ok" },
  invalida: { label: "Não vale", className: "bg-ground text-muted" },
} as const;

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Texto da recompensa (o mesmo do banco).
export function rewardText(type: string | null, value: number | null, offeringName: string | null, description: string | null) {
  if (description?.trim()) return description.trim();
  if (type === "desconto_pct") return `${Math.round(value ?? 0)}% de desconto`;
  if (type === "desconto_valor") return `${brl(value ?? 0)} de desconto`;
  if (type === "credito") return `${brl(value ?? 0)} de crédito`;
  if (type === "servico") return `${offeringName ?? "Serviço"} grátis`;
  if (type === "pontos") return `${Math.round(value ?? 0)} pontos`;
  return "Brinde";
}

// Código do indicador: começo do nome + 4 letras/números (sem letras que confundem).
export function newCode(name: string | null) {
  const base = (name ?? "").normalize("NFD").replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 5) || "AMIGO";
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let tail = "";
  for (let i = 0; i < 4; i++) tail += chars[Math.floor(Math.random() * chars.length)];
  return `${base}${tail}`;
}

export const referralLink = (code: string, origin = process.env.NEXT_PUBLIC_SITE_URL ?? "") => `${origin.replace(/\/$/, "")}/indicacao/${code}`;
export const portalLink = (token: string, origin = process.env.NEXT_PUBLIC_SITE_URL ?? "") => `${origin.replace(/\/$/, "")}/minhas-indicacoes/${token}`;
// Código escolhido pela equipe: letras, números e hífen (ex.: CARLA-STUDIO).
export const cleanCode = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);

export const DEFAULT_INVITE =
  "Oi, {primeiro_nome}! Que bom ter você com a gente 💜 Indique um amigo para a {empresa}: quem vier pelo seu link ganha {presente_amigo}, e você ganha {recompensa} quando ele for atendido. Seu link: {link_indicacao}\n\nAcompanhe suas indicações e prêmios: {painel_indicacao}";
