import type { EvoFailure, EvoGet } from "@/lib/evo/api";
import { chunks, debtExternalId, failedEvent, MIRROR_PAGE, newDebts, PAGE, paidEvent, parseDebt, parseMember, rowsOf, type EvoEvent, type MemberInfo, type MirrorRow } from "@/lib/evo/rules";

// A rodada diária de UM conector EVO (parte E-b). Só lê o EVO; grava avisos no formato da fatia 1 e os coloca na lista da parte 2a. Nada é enviado a ninguém.
// O banco entra pela interface EvoStore, então tudo aqui roda em teste sem banco e sem rede.
// Ordem, da mais importante para a menos: dívidas novas → alunos dessas dívidas → quem pagou → espelho. Se o teto acabar no meio, o que falta fica para amanhã.
export type EvoStore = {
  knownExternalIds(ids: string[]): Promise<Set<string>>;
  resolveMember(m: MemberInfo): Promise<{ id: string; optedOut: boolean } | null>; // cria o contato se não existir (E6)
  insertEvent(e: EvoEvent): Promise<{ ok: true; id: string } | { ok: false; duplicate: boolean }>;
  applyToList(eventId: string): Promise<void>;
  openListMembers(): Promise<{ memberId: number; contactId: string }[]>; // quem veio do EVO e está na lista em aberto
  upsertMirror(rows: MirrorRow[], contacts: Map<number, string>): Promise<void>;
};
export type RunInput = { startDate: string; fallbackLink: string | null; today: string; mirrorSkip: number };
export type RunResult = {
  ok: boolean; failure: EvoFailure | null; failureStatus: number | null; complete: boolean; mirrorSkip: number;
  novos: number; sem_celular: number; pagos: number; espelho: number; ignorados: number;
};

export async function runEvo(api: EvoGet, store: EvoStore, input: RunInput): Promise<RunResult> {
  const out: RunResult = { ok: true, failure: null, failureStatus: null, complete: false, mirrorSkip: input.mirrorSkip, novos: 0, sem_celular: 0, pagos: 0, espelho: 0, ignorados: 0 };
  const fail = (r: { kind: EvoFailure; status: number | null }) => { out.ok = false; out.failure = r.kind; out.failureStatus = r.status; return out; };

  // 1. Dívidas abertas com vencimento a partir do início (E4), em páginas de 50, até 3 páginas por rodada.
  const rows: unknown[] = [];
  for (let page = 0; page < 3; page++) {
    const r = await api("/api/v1/receivables/debtors", { debtStatus: 1, dueDateStart: input.startDate, take: PAGE, skip: page * PAGE });
    if (!r.ok) return fail(r);
    const got = rowsOf(r.data);
    rows.push(...got);
    if (got.length < PAGE) break;
  }
  const candidates = rows.map(parseDebt).filter((d) => d && d.open && d.dueDate >= input.startDate).map((d) => debtExternalId(d!));
  const known = await store.knownExternalIds(candidates);
  const { debts, openByMember } = newDebts(rows, input.startDate, known);

  // 2. Os alunos dessas dívidas, em lote (até 50 por chamada): telefone, nome e plano. O contato é encontrado ou criado (E6).
  const members = new Map<number, MemberInfo>();
  const contacts = new Map<number, string>();
  for (const ids of chunks([...new Set(debts.map((d) => d.memberId))], PAGE)) {
    const r = await api("/api/v2/members", { idsMembers: ids.join(","), showMemberships: "true", take: PAGE });
    if (!r.ok) return fail(r);
    for (const raw of rowsOf(r.data)) { const m = parseMember(raw); if (m) members.set(m.memberId, m); }
  }
  for (const d of debts) {
    const m = members.get(d.memberId) ?? null;
    let contact: { id: string; optedOut: boolean } | null = null;
    if (m?.phone) {
      contact = await store.resolveMember(m);
      if (contact) contacts.set(m.memberId, contact.id);
    }
    const ev = failedEvent(d, m, contact, openByMember.get(d.memberId) ?? 1, input.fallbackLink);
    const saved = await store.insertEvent(ev);
    if (!saved.ok) { out.ignorados++; continue; }
    if (ev.status === "contato_desconhecido") out.sem_celular++; else out.novos++;
    if (ev.contact_id) await store.applyToList(saved.id).catch(() => undefined); // a lista nunca derruba a rodada: o aviso fica registrado
  }

  // 3. Quem pagou: de quem veio do EVO e está na lista em aberto, quem não tem mais dívida aberta (desde o início) sai da lista.
  const listed = await store.openListMembers();
  const stillOpen = new Set<number>();
  for (const group of chunks([...new Set(listed.map((x) => x.memberId))], PAGE)) {
    const r = await api("/api/v1/receivables/debtors", { debtStatus: 1, dueDateStart: input.startDate, membersIds: group.join(","), take: PAGE });
    if (!r.ok) return fail(r);
    for (const raw of rowsOf(r.data)) { const d = parseDebt(raw); if (d?.open) stillOpen.add(d.memberId); }
  }
  for (const x of listed) {
    if (stillOpen.has(x.memberId)) continue;
    const saved = await store.insertEvent(paidEvent(x.memberId, x.contactId, input.today));
    if (!saved.ok) continue;
    out.pagos++;
    await store.applyToList(saved.id).catch(() => undefined);
  }
  out.complete = true; // a parte da cobrança terminou: o dia conta como feito, mesmo que o espelho pare no teto

  // 4. Espelho mínimo (E12): os alunos que já vieram nesta rodada e, se sobrar teto, uma página da volta completa (500 por dia), continuando de onde parou.
  if (members.size) { await store.upsertMirror([...members.values()].map((m) => m.mirror), contacts); out.espelho += members.size; }
  const r = await api("/api/v2/members", { showMemberships: "true", take: MIRROR_PAGE, skip: input.mirrorSkip });
  if (r.ok) {
    const page = rowsOf(r.data).map(parseMember).filter((m): m is MemberInfo => !!m);
    if (page.length) await store.upsertMirror(page.map((m) => m.mirror), new Map());
    out.espelho += page.length;
    out.mirrorSkip = page.length < MIRROR_PAGE ? 0 : input.mirrorSkip + MIRROR_PAGE;
  } else if (r.kind !== "teto") return fail(r);
  return out;
}

