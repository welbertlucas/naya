// Onboarding Inteligente (F1), fatia 5: a REVISÃO da proposta. Código puro: dado um item da proposta e a decisão humana, diz se ele pode ser aplicado ao Cérebro, se é ignorado,
// se já está igual ou se está BLOQUEADO (e por quê). Regras do desenho (docs/DESENHO_ONBOARDING_INTELIGENTE.md, seção 8): nada é aplicado sem aprovação; nunca sobrescreve em
// silêncio (divergência exige escolha); dado pessoal ou instrução para negar ser IA bloqueiam; item de confirmação reforçada só com a confirmação de quem tem esse escopo;
// preço que diverge do catálogo não conta como confirmado (D1).
import { type Actor, BUSINESS_CONTACT, detectAlerts, MIN_ANSWER, normalize, type ProposalItem } from "@/lib/onboarding-engine";

export type Decision = {
  action: "aprovar" | "recusar";
  text?: string; // texto editado pela pessoa (vale no lugar do proposto)
  resolution?: "manter" | "substituir"; // quando o item diverge do que já está no Cérebro
  ack_alerts?: boolean; // só abranda e-mail e telefone (dado profissional); CPF, saúde de pessoa e instrução para negar ser IA nunca são abrandados
  ack_catalog?: boolean; // valor que não está no catálogo, confirmado como correto por quem tem o escopo de confirmar
  confirmed?: { by: string; by_kind: Actor; at: string; grant_id?: string }; // gravado SÓ pelo servidor, depois de conferir o escopo de quem confirmou
  decided_by: string; decided_at: string;
};
export type Review = { decisions: Record<string, Decision> };

export type Offering = { name: string; price: number | string | null; promo_price: number | string | null };
export type Verdict = {
  item: ProposalItem;
  state: "aplicar" | "ignorar" | "igual" | "bloqueado";
  reasons: string[];
  final?: string; // texto que será gravado (com o aviso de "previsto", se for o caso)
  change?: "novo" | "diverge";
  conflict?: string[]; // valores em reais do texto que não estão no catálogo
};

export const PREVISTO_PREFIX = "Previsto (a academia ainda não inaugurou): ";
const BLOCKING = new Set(["cpf", "saude_de_pessoa", "instrucao_negar_ia"]);

// Valor numérico canônico: "99,90" = "99.90"; "899" = "899,00"; "1.299,00" = 1299.
export function canonNumber(token: string): string {
  const seps = token.match(/[.,]/g) ?? [];
  let t = token;
  if (seps.length) {
    const last = Math.max(token.lastIndexOf("."), token.lastIndexOf(","));
    const after = token.length - last - 1;
    const mixed = token.includes(".") && token.includes(",");
    const decimal = mixed || (seps.length === 1 && after !== 3) ? last : -1;
    t = decimal < 0 ? token.replace(/[.,]/g, "") : `${token.slice(0, decimal).replace(/[.,]/g, "")}.${token.slice(decimal + 1)}`;
  }
  const n = Number(t);
  return Number.isFinite(n) ? String(n) : token.replace(/\D/g, "");
}

// D1: valores em reais do texto que NÃO estão entre os preços (e promoções) do catálogo ativo. Sem catálogo com preço, não há com o que comparar: sem conflito.
// É heurística: um valor que não é preço de serviço (taxa, multa) também aparece aqui, e a pessoa decide (ack_catalog).
export function priceConflict(text: string, offerings: Offering[]): string[] {
  const known = new Set<string>();
  for (const o of offerings) for (const p of [o.price, o.promo_price]) if (p !== null && p !== undefined && p !== "") known.add(canonNumber(String(p).replace(".", ",")));
  if (!known.size) return [];
  const out: string[] = [];
  for (const m of text.matchAll(/R\$\s*(\d+(?:[.,]\d+)*)/gi)) if (!known.has(canonNumber(m[1]))) out.push(m[1]);
  return [...new Set(out)];
}

export function evaluate(item: ProposalItem, decision: Decision | undefined, offerings: Offering[]): Verdict {
  if (!decision) return { item, state: "bloqueado", reasons: ["Falta decidir: aprovar ou recusar."] };
  if (decision.action === "recusar") return { item, state: "ignorar", reasons: [] };

  const text = (decision.text ?? item.text).trim();
  const reasons: string[] = [];
  if (text.length < MIN_ANSWER) reasons.push("O texto está vazio ou curto demais.");

  for (const a of detectAlerts(text, { businessContact: BUSINESS_CONTACT.has(item.id) })) {
    if (BLOCKING.has(a.kind)) reasons.push(a.note);
    else if (!decision.ack_alerts) reasons.push(`${a.note} Se for um contato profissional, confirme.`);
  }

  const conflict = priceConflict(text, offerings);
  if (conflict.length && !decision.ack_catalog) reasons.push(`O valor R$ ${conflict.join(", R$ ")} não está no catálogo. O catálogo prevalece: corrija o texto ou peça a quem confirma para validar.`);

  // O que já existe no Cérebro: só para itens com chave (a FAQ é deduplicada na aplicação, pela pergunta).
  const existing = item.change === "diverge" ? item.existing : item.change === "igual" ? item.text : undefined;
  const change: "novo" | "diverge" | "igual" = !existing ? "novo" : normalize(existing) === normalize(text) ? "igual" : "diverge";
  if (change === "diverge" && !decision.resolution) reasons.push("Já existe uma resposta diferente no Cérebro: escolha manter a atual ou substituir.");

  const reinforced = item.confirmation === "reforcada" && change !== "igual";
  if (reinforced && !(decision.resolution === "manter" && change === "diverge") && !decision.confirmed) reasons.push("Falta a confirmação do dono (ou de quem recebeu esse escopo).");

  if (change === "diverge" && decision.resolution === "manter") return { item, state: "ignorar", reasons: [], change: "diverge" };
  if (reasons.length) return { item, state: "bloqueado", reasons, ...(conflict.length ? { conflict } : {}) };
  if (change === "igual") return { item, state: "igual", reasons: [], final: text };
  const final = item.previsto && !text.startsWith(PREVISTO_PREFIX) ? `${PREVISTO_PREFIX}${text}` : text;
  return { item, state: "aplicar", reasons: [], final, change, ...(conflict.length ? { conflict } : {}) };
}

export type Summary = { verdicts: Verdict[]; decided: number; total: number; allDecided: boolean; blocked: Verdict[]; toApply: Verdict[]; canApply: boolean };
export function summarize(items: ProposalItem[], review: Review | undefined, offerings: Offering[]): Summary {
  const verdicts = items.map((i) => evaluate(i, review?.decisions[i.id], offerings));
  const decided = items.filter((i) => review?.decisions[i.id]).length;
  const blocked = verdicts.filter((v) => v.state === "bloqueado");
  const toApply = verdicts.filter((v) => v.state === "aplicar");
  // Só se aplica quando TODO item foi decidido e nenhum está bloqueado (nada de aplicação parcial por engano).
  const allDecided = items.length > 0 && decided === items.length;
  return { verdicts, decided, total: items.length, allDecided, blocked, toApply, canApply: allDecided && !blocked.length && toApply.length > 0 };
}

// Lê a revisão guardada no jsonb com desconfiança.
export function parseReview(raw: unknown): Review {
  const out: Review = { decisions: {} };
  const d = raw && typeof raw === "object" ? (raw as Record<string, unknown>).decisions : null;
  if (!d || typeof d !== "object" || Array.isArray(d)) return out;
  for (const [id, v] of Object.entries(d as Record<string, unknown>)) {
    const x = v as Record<string, unknown>;
    if (!x || typeof x !== "object" || (x.action !== "aprovar" && x.action !== "recusar") || typeof x.decided_by !== "string" || typeof x.decided_at !== "string") continue;
    const dec: Decision = { action: x.action, decided_by: x.decided_by, decided_at: x.decided_at };
    if (typeof x.text === "string") dec.text = x.text.slice(0, 3000);
    if (x.resolution === "manter" || x.resolution === "substituir") dec.resolution = x.resolution;
    if (x.ack_alerts === true) dec.ack_alerts = true;
    if (x.ack_catalog === true) dec.ack_catalog = true;
    const c = x.confirmed as Record<string, unknown> | undefined;
    if (c && typeof c === "object" && typeof c.by === "string" && typeof c.at === "string" && (c.by_kind === "empresa" || c.by_kind === "equipe_naya")) {
      dec.confirmed = { by: c.by, by_kind: c.by_kind, at: c.at, ...(typeof c.grant_id === "string" ? { grant_id: c.grant_id } : {}) };
    }
    out.decisions[id] = dec;
  }
  return out;
}
