import { linkCheck, type LinkCheck } from "@/lib/integration-events";

// Disparo para inadimplentes, parte 2a (docs/DESENHO_DISPARO_COBRANCA.md): regras PURAS (sem banco, sem relógio global) do texto da cobrança e de quem fica de fora da lista.
// Nada daqui envia mensagem. "Fora da lista" é calculado na hora (pedir para sair, atendimento e cobrança recente mudam com o tempo) e vale igual na tela e, na 2b, no envio.
export const CHARGE_VARS: { key: string; label: string; example: string }[] = [
  { key: "nome", label: "Nome do contato (como veio do sistema)", example: "Carla" },
  { key: "empresa", label: "Nome da empresa", example: "Studio Exemplo" },
  { key: "valor", label: "Valor da cobrança", example: "R$ 129,90" },
  { key: "vencimento", label: "Vencimento", example: "30/10/2026" },
  { key: "plano", label: "Plano ou serviço", example: "Mensal" },
  { key: "link", label: "Link de pagamento", example: "https://pagamentos.suaempresa.com.br/abc" },
];
const KNOWN = new Set(CHARGE_VARS.map((v) => v.key));
export const CHARGE_EXAMPLE = Object.fromEntries(CHARGE_VARS.map((v) => [v.key, v.example])) as Record<string, string>;

// Sugestão inicial (tom neutro, sem ameaça, com caminho para a equipe). O dono muda como quiser; a IA nunca muda (C3).
export const DEFAULT_CHARGE_TEXT = "Oi, {nome}! Aqui é da {empresa}. Não conseguimos processar o pagamento de {valor} do plano {plano}, com vencimento em {vencimento}. Se quiser, você pode pagar por este link: {link}. Se já pagou ou tiver alguma dúvida, é só responder aqui que a nossa equipe te ajuda.";
export const TEXT_MIN = 20;
export const TEXT_MAX = 1000;
export const COOLDOWN_DAYS = 7; // C6: o mesmo contato não recebe outra cobrança antes disso

// Palavras que costumam soar como ameaça ou exposição numa cobrança (CDC, art. 42). Não bloqueiam: viram aviso para o dono revisar.
const HARSH = ["protesto", "serasa", "spc", "nome sujo", "negativa", "processo", "justiça", "judicial", "último aviso", "ultimo aviso", "advogado", "cartório", "cartorio"];

export type TextCheck = { ok: true; warnings: string[] } | { ok: false; error: string };
export function checkChargeText(raw: string): TextCheck {
  const body = raw.trim();
  if (body.length < TEXT_MIN) return { ok: false, error: `O texto precisa ter pelo menos ${TEXT_MIN} caracteres.` };
  if (body.length > TEXT_MAX) return { ok: false, error: `O texto pode ter até ${TEXT_MAX} caracteres.` };
  // Link escrito direto no texto iria igual para todos (cada cobrança tem o seu) e escaparia da conferência dos domínios: o link só entra por {link}.
  if (/https?:\/\/|www\./i.test(body)) return { ok: false, error: "Não escreva o link no texto: use {link}. O link vem do sistema do seu negócio, um para cada cobrança, e é conferido com os domínios cadastrados." };
  const unknown = [...new Set([...body.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).filter((k) => !KNOWN.has(k)))];
  if (unknown.length) return { ok: false, error: `Variável desconhecida: ${unknown.map((k) => `{${k.length > 40 ? `${k.slice(0, 40)}…` : k}}`).join(", ")}. Use só ${CHARGE_VARS.map((v) => `{${v.key}}`).join(", ")}.` };
  const lower = body.toLowerCase();
  const warnings = HARSH.filter((w) => lower.includes(w)).map((w) => `“${w}” pode soar como ameaça ou exposição numa cobrança. Revise o tom.`);
  return { ok: true, warnings };
}

// Valores do aviso prontos para o texto: vencimento ISO vira dd/mm/aaaa; número vira reais; o resto como veio (o sistema do cliente é a fonte, a Naya não recalcula).
export function chargeVars(raw: Record<string, unknown>, empresa: string): Record<string, string> {
  const out: Record<string, string> = { empresa };
  for (const [k, v] of Object.entries(raw)) {
    if (!KNOWN.has(k) || k === "empresa") continue;
    if (typeof v === "number" && Number.isFinite(v)) out[k] = k === "valor" ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : String(v);
    else if (typeof v === "string" && v.trim()) {
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim());
      out[k] = k === "vencimento" && iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : v.trim();
    }
  }
  return out;
}

// O texto final de um contato e as variáveis que faltam (variável vazia: a mensagem não sai).
export function renderCharge(body: string, vars: Record<string, string>): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = body.replace(/\{([a-z_]+)\}/g, (whole, key: string) => {
    const v = vars[key];
    if (v === undefined || v === "") { missing.add(key); return whole; }
    return v;
  });
  return { text, missing: [...missing] };
}

export type ItemState = {
  status: "incluido" | "removido_pelo_dono" | "cancelado";
  reason: string | null;
  textOk: boolean; // o texto salvo passa na conferência (checkChargeText)
  optedOut: boolean; // o contato pediu para não receber mensagens
  inService: boolean; // há conversa com a equipe (C10)
  lastSentAt: string | null; // última cobrança enviada a este contato (qualquer lista)
  link: LinkCheck; // o link do aviso contra os domínios cadastrados hoje
  missing: string[]; // variáveis do texto sem valor no aviso
  now: Date;
};
export type Eligibility = { ok: true } | { ok: false; reason: string };

// Por que este contato não receberia a cobrança agora (a primeira razão, na ordem em que o dono mais precisa saber).
export function eligibility(s: ItemState): Eligibility {
  if (s.status === "cancelado") return { ok: false, reason: s.reason ?? "cancelado" };
  if (s.status === "removido_pelo_dono") return { ok: false, reason: "você tirou da lista" };
  if (!s.textOk) return { ok: false, reason: "a mensagem da cobrança precisa de correção" };
  if (s.optedOut) return { ok: false, reason: "pediu para não receber mensagens" };
  if (s.inService) return { ok: false, reason: "em atendimento com a equipe" };
  if (s.lastSentAt && s.now.getTime() - new Date(s.lastSentAt).getTime() < COOLDOWN_DAYS * 86_400_000) return { ok: false, reason: `recebeu cobrança há menos de ${COOLDOWN_DAYS} dias` };
  if (s.link === "sem_lista") return { ok: false, reason: "o link não pode ser enviado: cadastre o domínio em Configurações > Integrações" };
  if (s.link === "fora_da_lista") return { ok: false, reason: "o link está fora dos domínios cadastrados" };
  if (s.missing.length) return { ok: false, reason: `o aviso não trouxe ${s.missing.map((k) => `{${k}}`).join(", ")}` };
  return { ok: true };
}

// O link do aviso (texto) conferido contra os domínios de todas as integrações da empresa.
export function linkStateOf(url: unknown, domains: string[]): LinkCheck {
  if (typeof url !== "string" || !url) return "sem_link";
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? linkCheck({ url: u.toString(), host: u.hostname.toLowerCase() }, domains) : "fora_da_lista";
  } catch { return "fora_da_lista"; }
}

// ---------- a lista como o dono vê ----------
export type ItemRow = {
  id: string; contact_id: string; status: ItemState["status"]; reason: string | null; events_count: number; vars: Record<string, unknown>; updated_at: string;
  contact: { name: string | null; phone: string | null; opted_out_at: string | null } | null;
  event?: { payload: { evo?: Record<string, unknown> } | null } | null; // aviso mais recente do item (o do EVO traz tentativas e motivo)
};
// E14 (conector EVO): tentativas de cobrança, motivo da recusa e dívidas abertas, só para o dono ver na lista. Nunca entram no texto da mensagem.
export type EvoNote = { attempts: number | null; reason: string | null; openDebts: number | null; fallbackLink: boolean };
export type ListEntry = {
  id: string; contactId: string; name: string; phoneTail: string | null; eventsCount: number; updatedAt: string;
  status: ItemState["status"]; message: string; eligibility: Eligibility; evo: EvoNote | null;
};
export function evoNote(evo: Record<string, unknown> | undefined): EvoNote | null {
  if (!evo) return null;
  const n = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
  return { attempts: n(evo.tentativas), reason: typeof evo.motivo === "string" && evo.motivo.trim() ? evo.motivo.trim().slice(0, 120) : null, openDebts: n(evo.debitos_abertos), fallbackLink: evo.link_reserva === true };
}
export type ListContext = { body: string; empresa: string; domains: string[]; inService: Set<string>; lastSent: Map<string, string>; now: Date };

// Junta o item, o contato e o texto: a mensagem final de cada um e, se não receberia, por quê. Quem receberia vem primeiro; depois os de fora, mais recentes antes.
export function buildListView(items: ItemRow[], ctx: ListContext): { entries: ListEntry[]; ready: number; out: number } {
  const textOk = checkChargeText(ctx.body).ok;
  const entries = items.map((it): ListEntry => {
    const vars = chargeVars(it.vars, ctx.empresa);
    const { text, missing } = renderCharge(ctx.body, vars);
    const el = eligibility({
      status: it.status, reason: it.reason, textOk, optedOut: !!it.contact?.opted_out_at, inService: ctx.inService.has(it.contact_id),
      lastSentAt: ctx.lastSent.get(it.contact_id) ?? null, link: linkStateOf(it.vars.link, ctx.domains), missing, now: ctx.now,
    });
    const phone = it.contact?.phone ?? null;
    return { id: it.id, contactId: it.contact_id, name: it.contact?.name || vars.nome || "Contato sem nome", phoneTail: phone ? phone.slice(-4) : null, eventsCount: it.events_count, updatedAt: it.updated_at, status: it.status, message: text, eligibility: el, evo: evoNote(it.event?.payload?.evo) };
  });
  entries.sort((a, b) => Number(b.eligibility.ok) - Number(a.eligibility.ok) || b.updatedAt.localeCompare(a.updatedAt));
  const ready = entries.filter((e) => e.eligibility.ok).length;
  return { entries, ready, out: entries.length - ready };
}
