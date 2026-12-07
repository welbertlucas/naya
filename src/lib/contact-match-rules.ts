import { cleanCnpj, cleanCpf } from "@/lib/cnpj";
import { hasRealName } from "@/lib/lead-rules";
import { normalizeBrPhone } from "@/lib/phone";

// Regras puras da identidade dos contatos (sem banco): normalizar, comparar, classificar e decidir. Quem executa é o `resolveContact`
// (src/lib/contact-resolve.ts), usado por TODOS os pontos que criam ou resolvem contato.
//
//   CORRESPONDÊNCIA FORTE: chave de identidade igual (telefone, e-mail, CPF/CNPJ, identidade de canal ou id externo de integração).
//   POSSÍVEL DUPLICIDADE:  sinais parciais (nome parecido + algo em comum, ou dois sinais sem o nome). Nome sozinho NUNCA basta.
//   NOVO:                  nada disso.

export type Origin = "ia" | "atendente" | "autocadastro" | "importacao" | "canal" | "indicacao" | "agendamento";
export type Classe = "forte" | "possivel" | "novo";

export type ContactInput = {
  name?: string | null; phone?: string | null; email?: string | null; cpf?: string | null; birthday?: string | null;
  channel?: { kind: string; id: string } | null;          // identidade de canal (Telegram, Instagram...)
  external?: { source: string; id: string } | null;        // id de uma integração externa (EVO etc.)
  source?: string | null; consent?: { channel: string } | null; tags?: string[]; extra?: Record<string, unknown>;
};
export type Normalized = { name: string | null; phone: string | null; email: string | null; cpf: string | null; birthday: string | null };
export type Candidate = { id: string; name: string | null; phone: string | null; email: string | null; cpf: string | null; birthday: string | null; needs_review: boolean; tags?: string[]; consent_at?: string | null; identityHit?: "canal" | "externo" };
export type Match = { candidate: Candidate; strength: "forte" | "possivel"; reasons: string[]; conflict: boolean; score: number };

export const GENERIC_MAILBOXES = new Set(["contato", "contact", "atendimento", "comercial", "vendas", "financeiro", "info", "admin", "suporte", "sac", "ola", "oi", "teste", "mail", "email", "geral"]);

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const normalizeName = (n: string | null | undefined) => strip(n ?? "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["de", "da", "do", "das", "dos", "e"]);
const tokens = (n: string) => normalizeName(n).split(" ").filter((t) => t && !STOP.has(t));
export const normalizeEmail = (e: string | null | undefined) => {
  const v = (e ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
};
export const normalizeCpf = (c: string | null | undefined) => cleanCpf(c) ?? cleanCnpj(c);
export const last8 = (phone: string | null) => (phone && phone.replace(/\D/g, "").length >= 8 ? phone.replace(/\D/g, "").slice(-8) : null);
export const emailLocal = (email: string | null) => {
  const l = email?.split("@")[0]?.replace(/[.+_-]/g, "") ?? "";
  return l.length >= 4 && !GENERIC_MAILBOXES.has(l) ? l : null;
};

export function normalizeInput(i: ContactInput): Normalized {
  return {
    name: i.name?.trim() ? i.name.trim().slice(0, 80) : null, phone: i.phone ? normalizeBrPhone(i.phone) : null, email: normalizeEmail(i.email),
    cpf: normalizeCpf(i.cpf), birthday: /^\d{4}-\d{2}-\d{2}$/.test(i.birthday ?? "") ? i.birthday! : null,
  };
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}
// 0 a 1. Compara nomes sem acento, ignorando "de/da/dos", tolerando um erro de digitação por palavra; primeiro e último nome pesam mais.
export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const ta = tokens(a ?? ""), tb = tokens(b ?? "");
  if (!ta.length || !tb.length) return 0;
  const match = (x: string, pool: string[]) => pool.some((y) => x === y || editDistanceAtMostOne(x, y) || (x.length === 1 && y.startsWith(x)) || (y.length === 1 && x.startsWith(y)));
  const hit = ta.filter((x) => match(x, tb)).length, hitB = tb.filter((y) => match(y, ta)).length;
  const base = (hit + hitB) / (ta.length + tb.length);
  const ends = (ta[0] === tb[0] || editDistanceAtMostOne(ta[0], tb[0])) && (ta.length === 1 || tb.length === 1 || ta.at(-1) === tb.at(-1) || editDistanceAtMostOne(ta.at(-1)!, tb.at(-1)!)) ? 1 : 0;
  return Math.min(1, base * 0.7 + ends * 0.3);
}

// Compara a pessoa que chegou com um cadastro existente. null = nada em comum que importe.
export function compareContact(input: ContactInput, n: Normalized, c: Candidate): Match | null {
  const strong: string[] = [];
  if (n.phone && c.phone && n.phone === c.phone) strong.push("telefone");
  if (n.email && c.email && n.email === c.email.toLowerCase()) strong.push("e-mail");
  if (n.cpf && c.cpf && n.cpf === c.cpf) strong.push("CPF/CNPJ");
  if (c.identityHit === "canal") strong.push("identidade do canal");
  if (c.identityHit === "externo") strong.push("id da integração");
  const sim = nameSimilarity(n.name, c.name);
  if (strong.length) {
    // Mesma chave, mas nomes reais e muito diferentes: continua sendo a mesma chave (telefone único), porém é um conflito que merece olhar humano.
    const conflict = hasRealName(n.name) && hasRealName(c.name) && sim < 0.34;
    return { candidate: c, strength: "forte", reasons: strong, conflict, score: 1 };
  }
  const signals: string[] = [];
  if (last8(n.phone) && last8(c.phone) && last8(n.phone) === last8(c.phone)) signals.push("final do telefone igual");
  if (emailLocal(n.email) && emailLocal(c.email) && emailLocal(n.email) === emailLocal(c.email)) signals.push("e-mail parecido");
  if (n.birthday && c.birthday && n.birthday === c.birthday) signals.push("mesmo aniversário");
  const nameClose = sim >= 0.8 && hasRealName(n.name) && hasRealName(c.name);
  if ((nameClose && signals.length >= 1) || signals.length >= 2) {
    return { candidate: c, strength: "possivel", reasons: [...(nameClose ? ["nome parecido"] : []), ...signals], conflict: false, score: Math.min(0.99, 0.5 + sim * 0.3 + signals.length * 0.1) };
  }
  return null;
}

export function classify(matches: Match[]): Classe {
  return matches.some((m) => m.strength === "forte") ? "forte" : matches.length ? "possivel" : "novo";
}

export type Decision = "reutilizar" | "criar" | "criar_para_revisar" | "bloquear" | "confirmar" | "ignorar";
export type DecideOptions = { confirmed?: boolean; onStrong?: "reutilizar" | "ignorar"; onPossible?: "ignorar" | "criar" };

// Política por origem. Nenhuma origem funde dois cadastros existentes: fusão é uma operação própria, com prévia e confirmação.
export function decide(origin: Origin, classe: Classe, o: DecideOptions = {}): Decision {
  if (classe === "novo") return "criar";
  if (origin === "atendente") {
    if (classe === "forte") return o.onStrong === "reutilizar" ? "reutilizar" : "bloquear";
    return o.confirmed ? "criar" : "confirmar";
  }
  if (origin === "importacao") {
    if (classe === "forte") return o.onStrong === "reutilizar" ? "reutilizar" : "ignorar";
    return o.onPossible === "criar" ? "criar_para_revisar" : "ignorar";
  }
  // IA, canais de entrada, autocadastro, indicação e agendamento online: forte reaproveita; possível cria marcado para revisão (a conversa não pode parar).
  return classe === "forte" ? "reutilizar" : "criar_para_revisar";
}

// Ao reaproveitar um cadastro, só preenche o que está vazio (nunca troca o que a equipe ou a própria pessoa já informou).
export function fillEmptyPatch(existing: Candidate, n: Normalized, extra?: { tags?: string[] }): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (n.name && !hasRealName(existing.name)) patch.name = n.name;
  if (n.phone && !existing.phone) patch.phone = n.phone;
  if (n.email && !existing.email) patch.email = n.email;
  if (n.cpf && !existing.cpf) patch.cpf = n.cpf;
  if (n.birthday && !existing.birthday) patch.birthday = n.birthday;
  if (extra?.tags?.length) patch.__tags = extra.tags;
  return patch;
}

// Entre vários cadastros com correspondência forte, qual é o principal: CPF, telefone e e-mail valem mais que a identidade de um canal.
export function pickPrimary(strong: Match[]): Match {
  const rank = (m: Match) => (m.reasons.includes("CPF/CNPJ") ? 4 : 0) + (m.reasons.includes("telefone") ? 3 : 0) + (m.reasons.includes("e-mail") ? 2 : 0) + (m.reasons.includes("id da integração") ? 1.5 : 0) + (m.reasons.includes("identidade do canal") ? 1 : 0);
  return [...strong].sort((a, b) => rank(b) - rank(a))[0];
}
