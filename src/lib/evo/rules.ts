import { normalizeBrPhone } from "@/lib/phone";

// Conector EVO (docs/DESENHO_CONECTOR_EVO.md, parte E-b): regras PURAS (sem banco, sem rede, sem relógio global). Só leem o que a API do EVO devolve e decidem o que vira aviso.
// Nada daqui envia mensagem. O formato real dos campos foi conferido no ensaio E-a (27/10/2026): telefone com 11 dígitos sem DDI, débito com `debtStatus` em texto ("open").
export const EVO_BASE = "https://evo-integracao-api.w12app.com.br";
export const EVO_LINK_DOMAIN = "evo-totem.w12app.com.br"; // domínio dos links de cobrança vistos no ensaio
export const DAY_CAP = 10; // E2: teto da Naya por dia
export const MONTH_CAP = 300; // E2: teto da Naya por mês
export const MAX_ATTEMPTS_PER_DAY = 3;
export const RETRY_AFTER_MIN = 15;
export const PAGE = 50; // máximo do /receivables/debtors
export const MIRROR_PAGE = 50; // página do espelho: 500 de uma vez fazia o EVO não responder a tempo (Itapoã, 07/12/2026)
export const MIRROR_PAGES_PER_RUN = 10; // várias páginas por rodada, até o teto do dia ou o tempo acabar
export const MIRROR_BUDGET_MS = 20_000; // não começa página nova depois disso (a rota do cron tem 60 s; a página em curso ainda pode levar 15 s no EVO e 20 s nos contatos)
// Carga inicial do espelho (decisão do dono, 08/12/2026): enquanto a primeira volta da lista não termina, das 2h30 às 5h o worker continua
// a importação a cada passagem, com teto de 30 consultas no dia. As 10 da rodada diária ficam reservadas até ela fechar o dia.
export const BOOT_DAY_CAP = 30;
export const BOOT_FROM_MIN = 2 * 60 + 30; // 2h30, depois da carga do Atlas (0h37 a ~2h10)
export const BOOT_TO_MIN = 5 * 60; // 5h, fim da janela indicada pelo suporte do EVO
export const BOOT_GAP_MIN = 4; // uma passagem por volta do worker (a cada 5 min), com folga para o atraso do agendador

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
// A resposta é uma lista reconhecida (e não um formato inesperado que rowsOf trataria como vazio)?
export const isList = (body: unknown): boolean => Array.isArray(body) || Array.isArray(obj(body)?.results) || Array.isArray(obj(body)?.data);
export const rowsOf = (body: unknown): unknown[] => (Array.isArray(body) ? body : Array.isArray(obj(body)?.results) ? (obj(body)!.results as unknown[]) : Array.isArray(obj(body)?.data) ? (obj(body)!.data as unknown[]) : []);

// ---------- dia, hora e teto ----------
// Dia e hora na empresa (o fuso vem de clients.timezone).
export function localNow(now: Date, timeZone: string): { day: string; hour: number; minute: number; month: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), month: `${p.year}-${p.month}` };
}
export const addDays = (isoDay: string, n: number) => new Date(Date.parse(`${isoDay}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type ConnectorState = {
  status: "ativo" | "desligado"; run_hour: number; last_run_date: string | null; attempts_date: string | null; attempts: number; last_attempt_at: string | null;
  req_day_date: string | null; req_day: number; req_month: string | null; req_month_count: number;
};
// A rodada de hoje já pode começar? (ligado, depois da hora, ainda não fechou o dia, até 3 tentativas, 15 min entre elas)
export function isDue(c: ConnectorState, now: Date, timeZone: string): boolean {
  if (c.status !== "ativo") return false;
  const t = localNow(now, timeZone);
  if (t.hour < c.run_hour || (c.last_run_date && c.last_run_date >= t.day)) return false;
  if (c.attempts_date === t.day && c.attempts >= MAX_ATTEMPTS_PER_DAY) return false;
  return !c.last_attempt_at || now.getTime() - Date.parse(c.last_attempt_at) >= RETRY_AFTER_MIN * 60_000;
}
// Quantas requisições ainda cabem hoje (E2), contando o dia e o mês no fuso da empresa.
// Durante a carga inicial (mirror_loaded false) o teto do dia sobe para BOOT_DAY_CAP; o do mês não muda.
export function budgetLeft(c: Pick<ConnectorState, "req_day_date" | "req_day" | "req_month" | "req_month_count">, now: Date, timeZone: string, dayCap = DAY_CAP): number {
  const t = localNow(now, timeZone);
  const usedDay = c.req_day_date === t.day ? c.req_day : 0;
  const usedMonth = c.req_month === t.month ? c.req_month_count : 0;
  return Math.max(0, Math.min(dayCap - usedDay, MONTH_CAP - usedMonth));
}

export const dayCapFor = (mirrorLoaded: boolean) => (mirrorLoaded ? DAY_CAP : BOOT_DAY_CAP);
export type BootState = ConnectorState & { mirror_loaded: boolean; mirror_tick_at: string | null };
// Quanto uma passagem da carga inicial pode usar: o teto da carga menos o que já foi usado, guardando DAY_CAP para a rodada diária
// enquanto ela não fechou o dia e, no mês, DAY_CAP para cada rodada diária que ainda falta (a carga nunca come o teto do mês das rodadas).
export function bootBudget(c: BootState, now: Date, timeZone: string): number {
  const t = localNow(now, timeZone);
  const todayOpen = !(c.last_run_date && c.last_run_date >= t.day);
  const [y, m, d] = t.day.split("-").map(Number);
  const daysAfter = new Date(Date.UTC(y, m, 0)).getUTCDate() - d;
  const usedDay = c.req_day_date === t.day ? c.req_day : 0;
  const usedMonth = c.req_month === t.month ? c.req_month_count : 0;
  const dayLeft = BOOT_DAY_CAP - usedDay - (todayOpen ? DAY_CAP : 0);
  const monthLeft = MONTH_CAP - usedMonth - DAY_CAP * (daysAfter + (todayOpen ? 1 : 0));
  return Math.max(0, Math.min(dayLeft, monthLeft));
}
// A passagem da carga inicial pode começar? (ligado, primeira volta não terminou, das 2h30 às 5h, uma por volta do worker, com teto sobrando)
export function isBootDue(c: BootState, now: Date, timeZone: string): boolean {
  if (c.status !== "ativo" || c.mirror_loaded) return false;
  const t = localNow(now, timeZone);
  const min = t.hour * 60 + t.minute;
  if (min < BOOT_FROM_MIN || min >= BOOT_TO_MIN) return false;
  if (c.mirror_tick_at && now.getTime() - Date.parse(c.mirror_tick_at) < BOOT_GAP_MIN * 60_000) return false;
  return bootBudget(c, now, timeZone) > 0;
}

// ---------- débitos (/receivables/debtors) ----------
export type Debt = {
  receivableId: number; memberId: number; amount: number; dueDate: string; open: boolean; link: string | null; linkFull: string | null;
  attempts: number | null; reason: string | null; membershipId: number | null;
};
const OPEN = /^(open|aberta|aberto|1)$/i;
export function parseDebt(raw: unknown): Debt | null {
  const r = obj(raw);
  const receivableId = int(r?.receivableId), memberId = int(r?.memberId), dueDate = day(r?.dueDate);
  const amount = typeof r?.debtAmount === "number" && Number.isFinite(r.debtAmount) && r.debtAmount > 0 ? Math.round(r.debtAmount * 100) / 100 : null;
  if (!r || !receivableId || !memberId || !dueDate || amount === null) return null;
  const https = (v: unknown) => (typeof v === "string" && /^https:\/\/\S+$/.test(v) && v.length <= 500 ? v : null);
  return {
    receivableId, memberId, amount, dueDate, open: OPEN.test(String(r.debtStatus ?? "")), link: https(r.checkoutLink), linkFull: https(r.checkoutLinkFullDebt),
    attempts: typeof r.chargeAttemptsCount === "number" && r.chargeAttemptsCount >= 0 ? r.chargeAttemptsCount : null, reason: text(r.lastAcquirerDeclineReason, 120), membershipId: int(r.idMemberMembership),
  };
}

// Dívidas novas que viram aviso: abertas, com vencimento a partir do início (E4) e que a Naya ainda não viu. Mais antigas primeiro, para a mais recente
// de cada pessoa ser a última aplicada na lista (E7). Junto vai quantas dívidas abertas cada pessoa tem.
export function newDebts(rows: unknown[], startDate: string, known: Set<string>): { debts: Debt[]; openByMember: Map<number, number> } {
  const all = rows.map(parseDebt).filter((d): d is Debt => !!d && d.open && d.dueDate >= startDate);
  const openByMember = new Map<number, number>();
  for (const d of all) openByMember.set(d.memberId, (openByMember.get(d.memberId) ?? 0) + 1);
  const debts = all.filter((d) => !known.has(debtExternalId(d))).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.receivableId - b.receivableId);
  return { debts, openByMember };
}
export const debtExternalId = (d: Pick<Debt, "receivableId">) => `evo:${d.receivableId}`;
export const paidExternalId = (memberId: number, isoDay: string) => `evo-paga:${memberId}:${isoDay}`;

// ---------- alunos (/v2/members) ----------
export type MemberInfo = { memberId: number; name: string | null; phone: string | null; birthday: string | null; plan: string | null; mirror: MirrorRow };
export type MirrorRow = {
  member_id: number; active: boolean | null; birth_md: string | null; last_access_date: string | null; membership_name: string | null;
  membership_start: string | null; membership_end: string | null; membership_status: string | null; signed_terms: boolean | null;
};
const firstWord = (s: string | null) => (s ? s.split(/\s+/)[0].slice(0, 60) : null);
// E5b: nome social quando o aluno pediu para usar, senão o primeiro nome.
export function memberName(m: Record<string, unknown>): string | null {
  const social = m.usePreferredName === true ? text(m.registerName, 100) : null;
  return firstWord(social ?? text(m.firstName, 100));
}
// O primeiro celular válido dos contatos do aluno, já no formato da Naya (55 + DDD + número).
export function memberPhone(m: Record<string, unknown>): string | null {
  for (const c of Array.isArray(m.contacts) ? m.contacts : []) {
    const o = obj(c);
    if (!o || !/cell|celular/i.test(String(o.contactType ?? ""))) continue;
    const p = normalizeBrPhone(String(o.description ?? ""));
    if (p && p.length === 13) return p;
  }
  return null;
}
// O contrato que vale para o aluno: o ativo de fim mais distante; sem ativo, o de fim mais recente.
function mainMembership(m: Record<string, unknown>): Record<string, unknown> | null {
  const list = (Array.isArray(m.memberships) ? m.memberships : []).map(obj).filter((x): x is Record<string, unknown> => !!x);
  const byEnd = (a: Record<string, unknown>, b: Record<string, unknown>) => String(day(b.endDate) ?? "").localeCompare(String(day(a.endDate) ?? ""));
  return list.filter((x) => /activ|ativ/i.test(String(x.membershipStatus ?? ""))).sort(byEnd)[0] ?? list.sort(byEnd)[0] ?? null;
}
// Lê só o que algum gatilho usa (E12). Documento, e-mail, endereço e o resto ficam de fora já aqui.
export function parseMember(raw: unknown): MemberInfo | null {
  const m = obj(raw);
  const memberId = int(m?.idMember);
  if (!m || !memberId) return null;
  const birth = day(m.birthDate);
  const ms = mainMembership(m);
  const access = day(m.lastAccessDate);
  return {
    memberId, name: memberName(m), phone: memberPhone(m), birthday: birth, plan: text(ms?.name, 120),
    mirror: {
      member_id: memberId, active: typeof m.status === "string" ? /activ|ativ/i.test(m.status) && !/inactiv|inativ/i.test(m.status) : null,
      birth_md: birth ? birth.slice(5) : null, last_access_date: access, membership_name: text(ms?.name, 120), membership_start: day(ms?.startDate),
      membership_end: day(ms?.endDate), membership_status: text(ms?.membershipStatus, 40), signed_terms: typeof ms?.signedTerms === "boolean" ? ms.signedTerms : null,
    },
  };
}

// ---------- o aviso no formato da fatia 1 ----------
export type EvoEvent = {
  external_id: string; event_type: "cobranca.falhou" | "cobranca.paga"; status: "registrado" | "contato_desconhecido" | "contato_descadastrado";
  reason: string | null; contact_id: string | null; contact_phone_tail: string | null; payload: Record<string, unknown>;
};
const hostOf = (u: string | null) => { try { return u ? new URL(u).hostname.toLowerCase() : null; } catch { return null; } };
// E13: o link da própria cobrança (bate com o valor); sem ele, o link de reserva da academia (E11). E14: tentativas e motivo vão para a tela, nunca para as variáveis do texto.
export function failedEvent(d: Debt, m: MemberInfo | null, contact: { id: string; optedOut: boolean } | null, openCount: number, fallbackLink: string | null): EvoEvent {
  const link = d.link ?? fallbackLink;
  const name = m?.name ?? null;
  const dados: Record<string, string | number> = { valor: d.amount, vencimento: d.dueDate };
  if (name) dados.nome = name;
  if (m?.plan) dados.plano = m.plan;
  if (link) dados.link = link;
  const status = !contact ? "contato_desconhecido" : contact.optedOut ? "contato_descadastrado" : "registrado";
  return {
    external_id: debtExternalId(d), event_type: "cobranca.falhou", status,
    reason: !m ? "aluno não encontrado no EVO" : !m.phone ? "aluno sem celular válido no EVO: nada será enviado" : contact?.optedOut ? "o contato pediu para não receber mensagens: nada será enviado" : null,
    contact_id: contact?.id ?? null, contact_phone_tail: m?.phone ? m.phone.slice(-4) : null,
    payload: {
      contato: { nome: name }, dados, ...(hostOf(link) ? { link_host: hostOf(link) } : {}),
      evo: { membro: d.memberId, recebivel: d.receivableId, tentativas: d.attempts, motivo: d.reason, debitos_abertos: openCount, link_reserva: !d.link && !!fallbackLink },
    },
  };
}
export function paidEvent(memberId: number, contactId: string, isoDay: string): EvoEvent {
  return {
    external_id: paidExternalId(memberId, isoDay), event_type: "cobranca.paga", status: "registrado", reason: "sem dívida aberta no EVO",
    contact_id: contactId, contact_phone_tail: null, payload: { contato: { nome: null }, dados: {}, evo: { membro: memberId } },
  };
}

export const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

// Máquina "Cobrança recusada (EVO)" (G1): desligada (null), nenhuma dívida entra na lista; ligada, só as que vencem a partir do maior entre o início do conector (E4) e o dia em que ela foi ligada.
export const chargeCutoff = (startDate: string, chargeSince: string | null, machineOn: boolean): string | null =>
  !machineOn || !chargeSince ? null : chargeSince > startDate ? chargeSince : startDate;

// H3: os alunos do espelho viram contatos aos poucos, sem requisição a mais ao EVO. Só quem tem celular e ainda não está ligado a um contato, até o limite da rodada.
export const LINK_PER_RUN = 200;
export const toLink = (page: MemberInfo[], linked: Set<number>, limit = LINK_PER_RUN) => page.filter((m) => m.phone && !linked.has(m.memberId)).slice(0, limit);
