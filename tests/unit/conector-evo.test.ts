// Conector EVO, parte E-b (docs/DESENHO_CONECTOR_EVO.md): regras puras, o cliente HTTP e a rodada diária com EVO e banco falsos. Os formatos seguem o ensaio E-a
// (27/10/2026): telefone com 11 dígitos sem DDI, debtStatus em texto, link de cobrança em evo-totem.w12app.com.br. Nenhuma rede, nenhum banco.
import { describe, expect, it, vi } from "vitest";
import { evoClient, type EvoGet, type EvoResult } from "@/lib/evo/api";
import { BOOT_DAY_CAP, bootBudget, budgetLeft, chargeCutoff, isBootDue, type BootState, failedEvent, LINK_PER_RUN, MIRROR_BUDGET_MS, MIRROR_PAGES_PER_RUN, toLink, isDue, localNow, memberName, memberPhone, newDebts, paidEvent, parseDebt, parseMember, type ConnectorState, type MemberInfo } from "@/lib/evo/rules";
import { runEvo, type EvoStore } from "@/lib/evo/sync";
import { evoNote } from "@/lib/dispatch-rules";

const TZ = "America/Sao_Paulo";
const at = (iso: string) => new Date(iso);
const debt = (o: Record<string, unknown> = {}) => ({
  memberId: 101, name: "ALUNO TESTE", memberStatus: "Active", receivableId: 9001, branchId: 7, dueDate: "2026-11-05T00:00:00", debtAmount: 129.9, debtStatus: "open",
  checkoutLink: "https://evo-totem.w12app.com.br/academia/1/site/checkout/abc", checkoutLinkFullDebt: "https://evo-totem.w12app.com.br/academia/1/site/checkout/full",
  chargeAttemptsCount: 6, lastAcquirerDeclineReason: "Saldo insuficiente", idMemberMembership: 55, ...o,
});
const member = (o: Record<string, unknown> = {}) => ({
  idMember: 101, firstName: "Carla Souza", registerName: "Cacau", usePreferredName: false, birthDate: "1990-04-12T00:00:00", document: "12345678900", address: "Rua X",
  status: "Active", lastAccessDate: "2026-10-20T08:00:00",
  contacts: [{ idContactType: 2, contactType: "Cellphone", ddi: null, description: "61992121026" }, { contactType: "E-mail", description: "carla@exemplo.com" }],
  memberships: [{ name: "Mensal", startDate: "2026-01-01T00:00:00", endDate: "2026-12-31T00:00:00", membershipStatus: "active", signedTerms: true }], ...o,
});
const state = (o: Partial<ConnectorState> = {}): ConnectorState => ({ status: "ativo", run_hour: 7, last_run_date: null, attempts_date: null, attempts: 0, last_attempt_at: null, req_day_date: null, req_day: 0, req_month: null, req_month_count: 0, ...o });

describe("dia, hora e teto (E2, E8)", () => {
  it("usa o fuso da empresa", () => {
    expect(localNow(at("2026-11-10T02:30:00Z"), TZ)).toEqual({ day: "2026-11-09", hour: 23, minute: 30, month: "2026-11" });
  });
  it("a rodada começa às 7h, uma vez por dia, com até 3 tentativas espaçadas", () => {
    expect(isDue(state(), at("2026-11-10T09:59:00Z"), TZ)).toBe(false); // 6h59
    expect(isDue(state(), at("2026-11-10T10:00:00Z"), TZ)).toBe(true);
    expect(isDue(state({ last_run_date: "2026-11-10" }), at("2026-11-10T15:00:00Z"), TZ)).toBe(false);
    expect(isDue(state({ attempts_date: "2026-11-10", attempts: 3 }), at("2026-11-10T15:00:00Z"), TZ)).toBe(false);
    expect(isDue(state({ attempts_date: "2026-11-10", attempts: 1, last_attempt_at: "2026-11-10T14:50:00Z" }), at("2026-11-10T15:00:00Z"), TZ)).toBe(false);
    expect(isDue(state({ attempts_date: "2026-11-10", attempts: 1, last_attempt_at: "2026-11-10T14:40:00Z" }), at("2026-11-10T15:00:00Z"), TZ)).toBe(true);
    expect(isDue(state({ status: "desligado" }), at("2026-11-10T15:00:00Z"), TZ)).toBe(false);
  });
  it("teto: 10 por dia e 300 por mês, o que acabar primeiro; dia e mês novos zeram", () => {
    const now = at("2026-11-10T15:00:00Z");
    expect(budgetLeft({ req_day_date: "2026-11-10", req_day: 7, req_month: "2026-11", req_month_count: 100 }, now, TZ)).toBe(3);
    expect(budgetLeft({ req_day_date: "2026-11-10", req_day: 2, req_month: "2026-11", req_month_count: 299 }, now, TZ)).toBe(1);
    expect(budgetLeft({ req_day_date: "2026-11-09", req_day: 10, req_month: "2026-10", req_month_count: 300 }, now, TZ)).toBe(10);
  });
});

describe("carga inicial do espelho (08/12/2026)", () => {
  const boot = (o: Partial<BootState> = {}): BootState => ({ ...state({ run_hour: 4 }), mirror_loaded: false, mirror_tick_at: null, ...o });
  it("só das 2h30 às 5h, enquanto a primeira volta não terminou, uma por volta do worker", () => {
    expect(isBootDue(boot(), at("2026-12-09T05:29:00Z"), TZ)).toBe(false); // 2h29
    expect(isBootDue(boot(), at("2026-12-09T05:30:00Z"), TZ)).toBe(true); // 2h30
    expect(isBootDue(boot(), at("2026-12-09T07:59:00Z"), TZ)).toBe(true); // 4h59
    expect(isBootDue(boot(), at("2026-12-09T08:00:00Z"), TZ)).toBe(false); // 5h
    expect(isBootDue(boot({ mirror_loaded: true }), at("2026-12-09T06:00:00Z"), TZ)).toBe(false);
    expect(isBootDue(boot({ status: "desligado" }), at("2026-12-09T06:00:00Z"), TZ)).toBe(false);
    expect(isBootDue(boot({ mirror_tick_at: "2026-12-09T05:57:00Z" }), at("2026-12-09T06:00:00Z"), TZ)).toBe(false);
    expect(isBootDue(boot({ mirror_tick_at: "2026-12-09T05:55:30Z" }), at("2026-12-09T06:00:00Z"), TZ)).toBe(true);
  });
  it("teto da carga: 30 no dia, guardando 10 para a rodada diária até ela fechar o dia; o do mês continua valendo", () => {
    const now = at("2026-12-09T06:00:00Z"); // 3h
    expect(bootBudget(boot(), now, TZ)).toBe(BOOT_DAY_CAP - 10);
    expect(bootBudget(boot({ req_day_date: "2026-12-09", req_day: 18 }), now, TZ)).toBe(2);
    expect(isBootDue(boot({ req_day_date: "2026-12-09", req_day: 20 }), now, TZ)).toBe(false);
    expect(bootBudget(boot({ req_day_date: "2026-12-09", req_day: 23, last_run_date: "2026-12-09" }), at("2026-12-09T07:30:00Z"), TZ)).toBe(7);
    expect(bootBudget(boot({ req_month: "2026-12", req_month_count: 295 }), now, TZ)).toBe(0);
    expect(budgetLeft(boot({ req_day_date: "2026-12-09", req_day: 12 }), now, TZ, BOOT_DAY_CAP)).toBe(18);
  });
  it("a carga nunca come o teto do mês das rodadas diárias: guarda 10 para cada dia que falta", () => {
    // 09/12: faltam 23 rodadas (hoje e mais 22 dias) = 230; com 60 usados no mês, sobram 10 para a carga
    expect(bootBudget(boot({ req_month: "2026-12", req_month_count: 60 }), at("2026-12-09T06:00:00Z"), TZ)).toBe(10);
    expect(isBootDue(boot({ req_month: "2026-12", req_month_count: 70 }), at("2026-12-09T06:00:00Z"), TZ)).toBe(false);
    // 31/12 depois da rodada do dia: nada mais a guardar no mês
    expect(bootBudget(boot({ req_month: "2026-12", req_month_count: 280, req_day_date: "2026-12-31", req_day: 10, last_run_date: "2026-12-31" }), at("2026-12-31T07:30:00Z"), TZ)).toBe(20);
  });
});

describe("dívidas do EVO", () => {
  it("lê o formato do ensaio e recusa o que não tem id, valor ou vencimento", () => {
    expect(parseDebt(debt())).toEqual({ receivableId: 9001, memberId: 101, amount: 129.9, dueDate: "2026-11-05", open: true, link: "https://evo-totem.w12app.com.br/academia/1/site/checkout/abc", linkFull: "https://evo-totem.w12app.com.br/academia/1/site/checkout/full", attempts: 6, reason: "Saldo insuficiente", membershipId: 55 });
    expect(parseDebt(debt({ receivableId: null }))).toBeNull();
    expect(parseDebt(debt({ debtAmount: 0 }))).toBeNull();
    expect(parseDebt(debt({ dueDate: "ontem" }))).toBeNull();
    expect(parseDebt(debt({ checkoutLink: "http://inseguro.com/x" }))?.link).toBeNull();
    expect(parseDebt(debt({ debtStatus: "recovered" }))?.open).toBe(false);
  });
  it("E4: só entram dívidas abertas com vencimento a partir do início; as já vistas não repetem; a mais recente de cada pessoa vem por último (E7)", () => {
    const rows = [debt({ receivableId: 3, dueDate: "2026-11-20T00:00:00" }), debt({ receivableId: 1, dueDate: "2026-10-01T00:00:00" }), debt({ receivableId: 2, dueDate: "2026-11-02T00:00:00" }),
      debt({ receivableId: 4, memberId: 202, debtStatus: "recovered" }), debt({ receivableId: 5, memberId: 303 })];
    const { debts, openByMember } = newDebts(rows, "2026-11-01", new Set(["evo:5"]));
    expect(debts.map((d) => d.receivableId)).toEqual([2, 3]);
    expect(openByMember.get(101)).toBe(2);
    expect(openByMember.has(202)).toBe(false);
  });
});

describe("alunos do EVO", () => {
  it("E5b: nome social só quando o aluno pediu; senão o primeiro nome", () => {
    expect(memberName(member())).toBe("Carla");
    expect(memberName(member({ usePreferredName: true }))).toBe("Cacau");
    expect(memberName(member({ firstName: null, usePreferredName: false }))).toBeNull();
  });
  it("telefone: o celular de 11 dígitos sem DDI vira 55 + DDD + número; e-mail e fixo não servem", () => {
    expect(memberPhone(member())).toBe("5561992121026");
    expect(memberPhone(member({ contacts: [{ contactType: "Telephone", description: "6133334444" }, { contactType: "E-mail", description: "x@y.com" }] }))).toBeNull();
    expect(memberPhone(member({ contacts: [{ contactType: "Cellphone", description: "(61) 99212-1026" }] }))).toBe("5561992121026");
  });
  it("E12: o espelho leva só o necessário (nada de documento, e-mail, endereço ou ano de nascimento)", () => {
    const m = parseMember(member())!;
    expect(m.mirror).toEqual({ member_id: 101, active: true, birth_md: "04-12", last_access_date: "2026-10-20", membership_name: "Mensal", membership_start: "2026-01-01", membership_end: "2026-12-31", membership_status: "active", signed_terms: true });
    expect(JSON.stringify(m)).not.toMatch(/12345678900|Rua X|carla@exemplo/);
    expect(parseMember(member({ status: "Inactive" }))!.mirror.active).toBe(false);
  });
});

describe("o aviso no formato da fatia 1", () => {
  const m = parseMember(member())!;
  it("E13: o link da própria cobrança; E14: tentativas e motivo ficam fora das variáveis do texto", () => {
    const e = failedEvent(parseDebt(debt())!, m, { id: "c1", optedOut: false }, 2, "https://reserva.com.br/pagar");
    expect(e).toMatchObject({ external_id: "evo:9001", event_type: "cobranca.falhou", status: "registrado", contact_id: "c1", contact_phone_tail: "1026" });
    expect(e.payload.dados).toEqual({ valor: 129.9, vencimento: "2026-11-05", nome: "Carla", plano: "Mensal", link: "https://evo-totem.w12app.com.br/academia/1/site/checkout/abc" });
    expect(e.payload.evo).toEqual({ membro: 101, recebivel: 9001, tentativas: 6, motivo: "Saldo insuficiente", debitos_abertos: 2, link_reserva: false });
    expect(e.payload.link_host).toBe("evo-totem.w12app.com.br");
  });
  it("E11: sem link do EVO, usa o de reserva e marca", () => {
    const e = failedEvent(parseDebt(debt({ checkoutLink: null }))!, m, { id: "c1", optedOut: false }, 1, "https://reserva.com.br/pagar");
    expect(e.payload.dados).toMatchObject({ link: "https://reserva.com.br/pagar" });
    expect((e.payload.evo as Record<string, unknown>).link_reserva).toBe(true);
  });
  it("sem celular: contato desconhecido; pediu para sair: descadastrado", () => {
    expect(failedEvent(parseDebt(debt())!, { ...m, phone: null }, null, 1, null)).toMatchObject({ status: "contato_desconhecido", contact_id: null, reason: expect.stringMatching(/sem celular/) });
    expect(failedEvent(parseDebt(debt())!, m, { id: "c1", optedOut: true }, 1, null)).toMatchObject({ status: "contato_descadastrado", contact_id: "c1" });
  });
  it("pago: um aviso por pessoa e por dia", () => {
    expect(paidEvent(101, "c1", "2026-11-10")).toMatchObject({ external_id: "evo-paga:101:2026-11-10", event_type: "cobranca.paga", contact_id: "c1" });
  });
  it("E14 na lista: só números e o motivo, com limite de tamanho", () => {
    expect(evoNote({ tentativas: 6, motivo: "  Cartão recusado  ", debitos_abertos: 2 })).toEqual({ attempts: 6, reason: "Cartão recusado", openDebts: 2, fallbackLink: false });
    expect(evoNote(undefined)).toBeNull();
    expect(evoNote({ tentativas: "6", motivo: 3 })).toEqual({ attempts: null, reason: null, openDebts: null, fallbackLink: false });
  });
});

describe("cliente HTTP do EVO", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  it("autenticação Basic com DNS e token; só GET; respeita o teto antes de chamar", async () => {
    const f = vi.fn(async () => ok([]));
    let left = 1;
    const get = evoClient({ dns: "academia1", token: "t".repeat(32) }, { take: () => left-- > 0, fetchFn: f as unknown as typeof fetch, sleep: async () => undefined });
    expect(await get("/api/v1/receivables/debtors", { take: 1 })).toEqual({ ok: true, data: [] });
    expect(await get("/api/v1/receivables/debtors", { take: 1 })).toEqual({ ok: false, kind: "teto", status: null });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://evo-integracao-api.w12app.com.br/api/v1/receivables/debtors?take=1");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from(`academia1:${"t".repeat(32)}`).toString("base64")}`);
    expect(init.method ?? "GET").toBe("GET");
  });
  it("429 é limite, 423 é bloqueio, 401/403 é credencial, sem resposta é fora do ar; o erro nunca traz URL nem corpo", async () => {
    const run = async (r: Response | null) => evoClient({ dns: "d1", token: "t".repeat(32) }, { take: () => true, fetchFn: (async () => { if (!r) throw new Error("rede"); return r; }) as unknown as typeof fetch, sleep: async () => undefined })("/x", {});
    expect(await run(new Response("x", { status: 429 }))).toEqual({ ok: false, kind: "limite", status: 429 });
    expect(await run(new Response("segredo no corpo", { status: 423 }))).toEqual({ ok: false, kind: "bloqueado", status: 423 });
    expect(await run(new Response("", { status: 401 }))).toEqual({ ok: false, kind: "credencial", status: 401 });
    // 401 com o EVO sobrecarregado ou sem conseguir entrar no próprio banco: passageiro, não desliga o conector
    expect(await run(new Response("Timeout expired. The timeout period elapsed", { status: 401 }))).toEqual({ ok: false, kind: "fora_do_ar", status: 401 });
    expect(await run(new Response("A connection was successfully established with the server, but then an error occurred during the login process", { status: 401 }))).toEqual({ ok: false, kind: "fora_do_ar", status: 401 });
    expect(await run(new Response("Unauthorized", { status: 401 }))).toEqual({ ok: false, kind: "credencial", status: 401 });
    expect(await run(null)).toEqual({ ok: false, kind: "fora_do_ar", status: null });
    expect(await run(new Response("não é json", { status: 200 }))).toEqual({ ok: false, kind: "resposta", status: 200 });
  });
  it("espera entre uma chamada e outra", async () => {
    const sleep = vi.fn(async () => undefined);
    const get = evoClient({ dns: "d1", token: "t".repeat(32) }, { take: () => true, fetchFn: (async () => ok([])) as unknown as typeof fetch, sleep, spacingMs: 1200 });
    await get("/a", {}); await get("/b", {});
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(1200);
  });
});

// EVO falso: responde por caminho e parâmetros; banco falso em memória.
function fakeApi(handler: (path: string, p: Record<string, string | number>) => EvoResult) {
  const calls: { path: string; params: Record<string, string | number> }[] = [];
  const api: EvoGet = async (path, params) => { calls.push({ path, params }); return handler(path, params); };
  return { api, calls };
}
function fakeStore(o: { known?: string[]; listed?: { memberId: number; contactId: string }[]; optedOut?: number[] } = {}) {
  const events: { id: string; external_id: string; event_type: string; status: string; contact_id: string | null; payload: Record<string, unknown> }[] = [];
  const applied: string[] = [];
  const mirror: { rows: unknown[]; contacts: Map<number, string> }[] = [];
  const linkedPages: number[][] = [];
  const store: EvoStore = {
    async knownExternalIds(ids) { return new Set(ids.filter((i) => (o.known ?? []).includes(i) || events.some((e) => e.external_id === i))); },
    async resolveMember(m: MemberInfo) { return { id: `c-${m.memberId}`, optedOut: (o.optedOut ?? []).includes(m.memberId) }; },
    async insertEvent(e) { if (events.some((x) => x.external_id === e.external_id)) return { ok: false, duplicate: true }; const id = `e${events.length + 1}`; events.push({ id, ...e }); return { ok: true, id }; },
    async applyToList(id) { applied.push(id); },
    async openListMembers() { return o.listed ?? []; },
    async upsertMirror(rows, contacts) { mirror.push({ rows, contacts }); },
    async linkMembers(page) { linkedPages.push(page.map((m) => m.memberId)); return page.filter((m) => m.phone).length; },
  };
  return { store, events, applied, mirror, linkedPages };
}
const INPUT = { startDate: "2026-11-01", chargeFrom: "2026-11-01" as string | null, fallbackLink: null, today: "2026-11-10", mirrorSkip: 0 };

describe("a rodada diária", () => {
  it("dívidas novas viram avisos na lista; quem não tem celular fica registrado sem entrar; o espelho anda", async () => {
    const { api, calls } = fakeApi((path, p) => {
      if (path.endsWith("/debtors") && !p.membersIds) return { ok: true, data: [debt(), debt({ receivableId: 9002, memberId: 102 }), debt({ receivableId: 1, dueDate: "2026-09-01T00:00:00" })] };
      if (path.endsWith("/members") && p.idsMembers) return { ok: true, data: [member(), member({ idMember: 102, contacts: [] })] };
      if (path.endsWith("/members")) return { ok: true, data: [member({ idMember: 500 })] };
      return { ok: true, data: [] };
    });
    const s = fakeStore();
    const r = await runEvo(api, s.store, INPUT);
    expect(r).toMatchObject({ ok: true, complete: true, novos: 1, sem_celular: 1, pagos: 0, espelho: 3, mirrorSkip: 0 });
    expect(s.events.map((e) => [e.external_id, e.status])).toEqual([["evo:9001", "registrado"], ["evo:9002", "contato_desconhecido"]]);
    expect(s.applied).toEqual(["e1"]); // só o que tem contato vai para a lista
    expect(calls.find((c) => c.path.endsWith("/debtors"))!.params).toMatchObject({ debtStatus: 1, dueDateStart: "2026-11-01", take: 50, skip: 0 });
    expect(calls.find((c) => c.params.idsMembers)!.params.idsMembers).toBe("101,102");
    expect(s.mirror[0].contacts.get(101)).toBe("c-101");
  });
  it("rodar de novo no mesmo dia não repete aviso", async () => {
    const { api } = fakeApi((path) => (path.endsWith("/debtors") ? { ok: true, data: [debt()] } : { ok: true, data: [member()] }));
    const r = await runEvo(api, fakeStore({ known: ["evo:9001"] }).store, INPUT);
    expect(r.novos).toBe(0);
  });
  it("quem estava na lista e não tem mais dívida aberta vira 'pago' e sai; quem ainda deve continua", async () => {
    const { api, calls } = fakeApi((path, p) => {
      if (path.endsWith("/debtors") && p.membersIds) return { ok: true, data: [debt({ memberId: 202, receivableId: 7 })] };
      return { ok: true, data: [] };
    });
    const s = fakeStore({ listed: [{ memberId: 101, contactId: "c-101" }, { memberId: 202, contactId: "c-202" }] });
    const r = await runEvo(api, s.store, INPUT);
    expect(r.pagos).toBe(1);
    expect(s.events).toEqual([expect.objectContaining({ external_id: "evo-paga:101:2026-11-10", event_type: "cobranca.paga", contact_id: "c-101" })]);
    expect(calls.find((c) => c.params.membersIds)!.params).toMatchObject({ membersIds: "101,202", debtStatus: 1, dueDateStart: "2026-11-01" });
  });
  it("teto no meio: a cobrança termina e o espelho fica para amanhã, sem erro", async () => {
    let left = 2;
    const { api } = fakeApi(() => ({ ok: true, data: [] }));
    const gated: EvoGet = async (path, p) => (left-- > 0 ? api(path, p) : { ok: false, kind: "teto", status: null });
    const r = await runEvo(gated, fakeStore({ listed: [{ memberId: 101, contactId: "c-101" }] }).store, INPUT);
    expect(r).toMatchObject({ ok: true, complete: true, espelho: 0, mirrorSkip: 0 });
  });
  it("423 na primeira chamada: para sem gravar nada e devolve o bloqueio (o conector desliga)", async () => {
    const { api, calls } = fakeApi(() => ({ ok: false, kind: "bloqueado", status: 423 }));
    const s = fakeStore();
    const r = await runEvo(api, s.store, INPUT);
    expect(r).toMatchObject({ ok: false, failure: "bloqueado", complete: false });
    expect(calls).toHaveLength(1);
    expect(s.events).toHaveLength(0);
  });
  it("espelho: páginas de 50, várias por rodada; para no teto e continua de onde parou", async () => {
    const full = Array.from({ length: 50 }, (_, i) => member({ idMember: 1000 + i }));
    let left = 3;
    const { api, calls } = fakeApi((path, p) => (path.endsWith("/members") && !p.idsMembers ? { ok: true, data: full } : { ok: true, data: [] }));
    const gated: EvoGet = async (path, p) => (left-- > 0 ? api(path, p) : { ok: false, kind: "teto", status: null });
    const r = await runEvo(gated, fakeStore().store, { ...INPUT, chargeFrom: null, mirrorSkip: 500 });
    expect(r).toMatchObject({ ok: true, complete: true, espelho: 150, mirrorSkip: 650 });
    expect(calls.map((c) => [c.params.take, c.params.skip])).toEqual([[50, 500], [50, 550], [50, 600]]);
  });
  it("espelho: página curta volta ao começo e encerra a rodada", async () => {
    const { api, calls } = fakeApi((path, p) => (path.endsWith("/members") && !p.idsMembers ? { ok: true, data: [member({ idMember: 9 })] } : { ok: true, data: [] }));
    const r = await runEvo(api, fakeStore().store, { ...INPUT, chargeFrom: null, mirrorSkip: 300 });
    expect(r).toMatchObject({ ok: true, complete: true, espelho: 1, mirrorSkip: 0 });
    expect(calls).toHaveLength(1);
  });
  it("espelho: nunca passa de MIRROR_PAGES_PER_RUN páginas nem começa página nova depois do tempo", async () => {
    const full = Array.from({ length: 50 }, (_, i) => member({ idMember: 1 + i }));
    const { api, calls } = fakeApi((path, p) => (path.endsWith("/members") && !p.idsMembers ? { ok: true, data: full } : { ok: true, data: [] }));
    await runEvo(api, fakeStore().store, { ...INPUT, chargeFrom: null });
    expect(calls).toHaveLength(MIRROR_PAGES_PER_RUN);
    let t = 0;
    const slow = fakeApi((path, p) => { t += MIRROR_BUDGET_MS / 2; return path.endsWith("/members") && !p.idsMembers ? { ok: true, data: full } : { ok: true, data: [] }; });
    const r = await runEvo(slow.api, fakeStore().store, { ...INPUT, chargeFrom: null, clock: () => t });
    expect(slow.calls).toHaveLength(2);
    expect(r.mirrorSkip).toBe(100);
  });
  it("passagem da carga inicial: só o espelho, sem ler dívidas nem quem pagou; fim da lista marca a volta completa", async () => {
    const full = Array.from({ length: 50 }, (_, i) => member({ idMember: 1 + i }));
    const { api, calls } = fakeApi((path, p) => (path.endsWith("/members") && !p.idsMembers ? { ok: true, data: Number(p.skip) >= 150 ? [member({ idMember: 999 })] : full } : { ok: true, data: [] }));
    const s = fakeStore({ listed: [{ memberId: 101, contactId: "c-101" }] });
    const r = await runEvo(api, s.store, { ...INPUT, mirrorOnly: true, mirrorSkip: 100 });
    expect(calls.every((c) => c.path.endsWith("/members") && !c.params.idsMembers)).toBe(true);
    expect(calls.map((c) => c.params.skip)).toEqual([100, 150]);
    expect(r).toMatchObject({ ok: true, espelho: 51, mirrorSkip: 0, lapDone: true, pagos: 0, novos: 0 });
    expect(s.events).toHaveLength(0);
  });
  it("resposta em formato estranho não encerra a carga inicial", async () => {
    const { api } = fakeApi(() => ({ ok: true, data: { erro: "inesperado" } }));
    const r = await runEvo(api, fakeStore().store, { ...INPUT, mirrorOnly: true, mirrorSkip: 200 });
    expect(r).toMatchObject({ ok: true, espelho: 0, lapDone: false });
  });
  it("passagem da carga inicial: no teto ou no tempo, para sem marcar a volta completa", async () => {
    const full = Array.from({ length: 50 }, (_, i) => member({ idMember: 1 + i }));
    let left = 1;
    const { api } = fakeApi(() => ({ ok: true, data: full }));
    const gated: EvoGet = async (path, p) => (left-- > 0 ? api(path, p) : { ok: false, kind: "teto", status: null });
    const r = await runEvo(gated, fakeStore().store, { ...INPUT, mirrorOnly: true });
    expect(r).toMatchObject({ ok: true, espelho: 50, mirrorSkip: 50, lapDone: false });
  });
  it("espelho falhou (EVO não respondeu): o que andou fica, o erro guarda o código e o dia não conta como feito", async () => {
    const full = Array.from({ length: 50 }, (_, i) => member({ idMember: 1 + i }));
    let n = 0;
    const { api } = fakeApi(() => (++n === 1 ? { ok: true, data: full } : { ok: false, kind: "fora_do_ar", status: 504 }));
    const r = await runEvo(api, fakeStore().store, { ...INPUT, chargeFrom: null });
    expect(r).toMatchObject({ ok: false, failure: "fora_do_ar", failureStatus: 504, complete: false, espelho: 50, mirrorSkip: 50 });
  });
  it("lista falhar não derruba a rodada", async () => {
    const { api } = fakeApi((path, p) => (path.endsWith("/debtors") && !p.membersIds ? { ok: true, data: [debt()] } : path.endsWith("/members") && p.idsMembers ? { ok: true, data: [member()] } : { ok: true, data: [] }));
    const s = fakeStore();
    s.store.applyToList = async () => { throw new Error("rpc"); };
    expect((await runEvo(api, s.store, INPUT)).novos).toBe(1);
  });
});

describe("máquina Cobrança recusada (EVO) e contatos dos alunos (G1, H3)", () => {
  it("corte: desligada não lista nada; ligada usa o maior entre o início do conector e o dia em que foi ligada", () => {
    expect(chargeCutoff("2026-11-01", "2026-11-20", false)).toBeNull();
    expect(chargeCutoff("2026-11-01", null, true)).toBeNull(); // nunca foi ligada
    expect(chargeCutoff("2026-11-01", "2026-11-20", true)).toBe("2026-11-20");
    expect(chargeCutoff("2026-11-01", "2026-10-15", true)).toBe("2026-11-01");
  });
  it("máquina desligada: não lê dívidas nem cria aviso, mas confere quem pagou e o espelho anda", async () => {
    const { api, calls } = fakeApi((path, p) => {
      if (path.endsWith("/debtors") && p.membersIds) return { ok: true, data: [] };
      if (path.endsWith("/debtors")) return { ok: true, data: [debt()] };
      if (path.endsWith("/members")) return { ok: true, data: [member({ idMember: 500 })] };
      return { ok: true, data: [] };
    });
    const s = fakeStore({ listed: [{ memberId: 101, contactId: "c-101" }] });
    const r = await runEvo(api, s.store, { ...INPUT, chargeFrom: null });
    expect(r).toMatchObject({ ok: true, complete: true, novos: 0, pagos: 1, espelho: 1, contatos: 1 });
    expect(calls.some((c) => c.path.endsWith("/debtors") && !c.params.membersIds)).toBe(false);
    expect(s.events.map((e) => e.event_type)).toEqual(["cobranca.paga"]);
  });
  it("máquina ligada depois do início: a leitura de dívidas começa no dia em que foi ligada", async () => {
    const { api, calls } = fakeApi(() => ({ ok: true, data: [] }));
    await runEvo(api, fakeStore().store, { ...INPUT, chargeFrom: "2026-11-20" });
    expect(calls.find((c) => c.path.endsWith("/debtors"))!.params.dueDateStart).toBe("2026-11-20");
  });
  it("H3: a página do espelho vai para os contatos; falha nos contatos não derruba a rodada", async () => {
    const { api } = fakeApi((path, p) => (path.endsWith("/members") && !p.idsMembers ? { ok: true, data: [member({ idMember: 700 }), member({ idMember: 701, contacts: [] })] } : { ok: true, data: [] }));
    const s = fakeStore();
    expect((await runEvo(api, s.store, INPUT)).contatos).toBe(1);
    expect(s.linkedPages).toEqual([[700, 701]]);
    s.store.linkMembers = async () => { throw new Error("banco"); };
    expect(await runEvo(api, s.store, INPUT)).toMatchObject({ ok: true, complete: true, contatos: 0 });
  });
  it("H3: só quem tem celular e ainda não é contato, até o limite da rodada", () => {
    const page = [parseMember(member({ idMember: 1 }))!, parseMember(member({ idMember: 2, contacts: [] }))!, parseMember(member({ idMember: 3 }))!];
    expect(toLink(page, new Set([3])).map((m) => m.memberId)).toEqual([1]);
    const many = Array.from({ length: LINK_PER_RUN + 5 }, (_, i) => parseMember(member({ idMember: 10 + i }))!);
    expect(toLink(many, new Set())).toHaveLength(LINK_PER_RUN);
  });
});
