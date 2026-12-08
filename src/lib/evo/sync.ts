import type { EvoFailure, EvoGet } from "@/lib/evo/api";
import { chunks, debtExternalId, failedEvent, isList, MIRROR_BUDGET_MS, MIRROR_PAGE, MIRROR_PAGES_PER_RUN, newDebts, PAGE, paidEvent, parseDebt, parseMember, rowsOf, type EvoEvent, type MemberInfo, type MirrorRow } from "@/lib/evo/rules";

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
  linkMembers(page: MemberInfo[]): Promise<number>; // H3: alunos do espelho viram contatos; devolve quantos foram ligados
};
// chargeFrom: de que vencimento as dívidas entram na lista (chargeCutoff); null = máquina "Cobrança recusada (EVO)" desligada, nenhuma entra.
export type RunInput = { startDate: string; chargeFrom: string | null; fallbackLink: string | null; today: string; mirrorSkip: number; clock?: () => number; mirrorOnly?: boolean };
export type RunResult = {
  ok: boolean; failure: EvoFailure | null; failureStatus: number | null; complete: boolean; mirrorSkip: number; lapDone: boolean;
  novos: number; sem_celular: number; pagos: number; espelho: number; contatos: number; ignorados: number;
};

export async function runEvo(api: EvoGet, store: EvoStore, input: RunInput): Promise<RunResult> {
  const clock = input.clock ?? Date.now;
  const started = clock();
  const out: RunResult = { ok: true, failure: null, failureStatus: null, complete: false, mirrorSkip: input.mirrorSkip, lapDone: false, novos: 0, sem_celular: 0, pagos: 0, espelho: 0, contatos: 0, ignorados: 0 };
  const fail = (r: { kind: EvoFailure; status: number | null }) => { out.ok = false; out.failure = r.kind; out.failureStatus = r.status; return out; };
  // Passagem da carga inicial: só o espelho (cobrança, quem pagou e ausências ficam com a rodada diária).
  if (input.mirrorOnly) { await mirrorPages(); return out; }

  // 1. Dívidas abertas com vencimento a partir do corte (E4 e a máquina), em páginas de 50, até 3 páginas por rodada. Máquina desligada: pula 1 e 2.
  const rows: unknown[] = [];
  const from = input.chargeFrom;
  for (let page = 0; from && page < 3; page++) {
    const r = await api("/api/v1/receivables/debtors", { debtStatus: 1, dueDateStart: from, take: PAGE, skip: page * PAGE });
    if (!r.ok) return fail(r);
    const got = rowsOf(r.data);
    rows.push(...got);
    if (got.length < PAGE) break;
  }
  const candidates = from ? rows.map(parseDebt).filter((d) => d && d.open && d.dueDate >= from).map((d) => debtExternalId(d!)) : [];
  const known = candidates.length ? await store.knownExternalIds(candidates) : new Set<string>();
  const { debts, openByMember } = from ? newDebts(rows, from, known) : { debts: [], openByMember: new Map<number, number>() };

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

  // 3. Quem pagou (roda com a máquina ligada ou desligada: quem pagou nunca fica na lista): de quem veio do EVO e está na lista em aberto, quem não tem mais dívida aberta (desde o início) sai da lista.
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

  // 4. Espelho mínimo (E12): os alunos que já vieram nesta rodada e, se sobrar teto, páginas de 50 da volta completa, continuando de onde parou,
  // até o teto do dia, MIRROR_PAGES_PER_RUN páginas ou o tempo acabar. Os alunos de cada página com celular viram contatos (H3).
  if (members.size) { await store.upsertMirror([...members.values()].map((m) => m.mirror), contacts); out.espelho += members.size; }
  await mirrorPages();
  return out;

  async function mirrorPages() {
    for (let n = 0; n < MIRROR_PAGES_PER_RUN && clock() - started < MIRROR_BUDGET_MS; n++) {
      const r = await api("/api/v2/members", { showMemberships: "true", take: MIRROR_PAGE, skip: out.mirrorSkip });
      if (!r.ok) {
        if (r.kind === "teto") break;
        out.complete = false; out.ok = false; out.failure = r.kind; out.failureStatus = r.status; return; // só o espelho falhou: o que já andou fica salvo e a rodada tenta de novo mais tarde no mesmo dia
      }
      const page = rowsOf(r.data).map(parseMember).filter((m): m is MemberInfo => !!m);
      if (page.length) {
        await store.upsertMirror(page.map((m) => m.mirror), new Map());
        out.contatos += await store.linkMembers(page).catch(() => 0); // contato que falhar fica para a próxima volta do espelho
      }
      out.espelho += page.length;
      // fim da lista: a próxima volta começa do início. Só uma lista reconhecida encerra a carga inicial (formato estranho não trava a importação).
      if (rowsOf(r.data).length < MIRROR_PAGE) { out.mirrorSkip = 0; out.lapDone = isList(r.data); break; }
      out.mirrorSkip += MIRROR_PAGE;
    }
  }
}

