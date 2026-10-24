// M0 (avaliação B3), ATUALIZADO NO M1: caracterização do que o banco permite com a Agenda desligada em `on`.
//
// No M0 (PR anterior) este arquivo retratava o comportamento ANTES do M1: a escrita direta em `appointments` passava. O M1 (migração
// 20261214000007) bloqueia essa escrita; as asserções que mudaram estão nos testes "ESCRITA" e "efeitos indiretos" (o diff deste arquivo no M1 e no M2
// mostra exatamente o que mudou). No M3 (20261214000013) a leitura linha a linha também passou a exigir permissão e módulo: os pontos "LEITURA" mudaram de propósito (só a equipe Naya lê com a Agenda desligada em on).
// A matriz completa (papel x modo x estado da Agenda x comando) está em modulos-agenda-rls-escrita.test.ts.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let noPerm: string; // membro da A com perfil sem nenhuma permissão
let staff: string;

type Role = "postgres" | "service" | { user: string };
const asRole = async (who: Role) => {
  await db.query("reset role");
  if (who === "postgres") return;
  if (who === "service") {
    await db.query("select set_config('request.jwt.claims', '', true)");
    await db.query("set local role service_role");
    return;
  }
  await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.user, role: "authenticated" })]);
  await db.query("set local role authenticated");
};
// Tudo numa transação desfeita no fim.
async function tx<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try { return await fn(); } finally { await db.query("rollback"); }
}

// Recusa esperada dentro da transação: sem savepoint o erro aborta o resto da transação.
async function denied(p: () => Promise<unknown>): Promise<string> {
  await db.query("savepoint negado");
  try { return await rejects(p()); } finally { await db.query("rollback to savepoint negado"); }
}

const setEnforcement = (c: Company, mode: string) => db.query("update clients set module_enforcement = $2 where id = $1", [c.id, mode]);
const setAgenda = (c: Company, status: "enabled" | "disabled") => db.query("update client_modules set status = $2 where client_id = $1 and module_key = 'agenda'", [c.id, status]);
const agendaOffOn = async (c: Company) => { await setEnforcement(c, "on"); await setAgenda(c, "disabled"); };
const count = async (sql: string, params: unknown[]) => Number((await db.query(sql, params)).rows[0].n);
const nAppts = (c: Company) => count("select count(*)::int as n from appointments where client_id = $1", [c.id]);
const DAY = 86400000;
const when = (days: number) => new Date(Date.now() + days * DAY).toISOString();
// Sem profissional: o horário de cada teste não conflita com o da fixture nem com os outros (a exclusão só vale com profissional).
const insertAppt = (c: Company, days = 5) =>
  db.query("insert into appointments (client_id, contact_id, offering_id, starts_at, ends_at) values ($1, $2, $3, $4, $5) returning id",
    [c.id, c.ids.contact, c.ids.offering, when(days), new Date(Date.parse(when(days)) + 3600000).toISOString()]);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "CA");
  B = await company(db, "CB");
  noPerm = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [noPerm, `sem-perm-${noPerm.slice(0, 8)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms) values ($1, 'Sem permissões', '{}') returning id", [A.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Sem permissões')", [A.id, noPerm, role]);
  staff = await staffUser(db);
}, 60000);
afterAll(async () => db?.close());

describe("semântica dos três modos (decisão do servidor, que as policies não usam)", () => {
  const state = async () => (await db.query("select public.module_state($1, 'agenda') as s, public.module_allowed($1, 'agenda') as ok", [A.id])).rows[0];
  it("Agenda desligada: off libera, shadow libera mas marca o bloqueio hipotético, on bloqueia", async () => {
    await tx(async () => {
      await setAgenda(A, "disabled");
      await setEnforcement(A, "off");
      expect(await state()).toEqual({ s: "allowed", ok: true });
      await setEnforcement(A, "shadow");
      expect(await state()).toEqual({ s: "shadow_blocked", ok: true });
      await setEnforcement(A, "on");
      expect(await state()).toEqual({ s: "blocked", ok: false });
    });
  });
  it("Agenda ligada: libera nos três modos", async () => {
    await tx(async () => {
      for (const mode of ["off", "shadow", "on"]) {
        await setEnforcement(A, mode);
        expect(await state(), mode).toEqual({ s: "allowed", ok: true });
      }
    });
  });
});

describe("LEITURA com a Agenda desligada em on (M3: linha a linha só para a equipe Naya; fatos e agregados neutros, D2)", () => {
  it("dono, recepção e membro sem permissões NÃO leem agendamentos nem histórico; a equipe Naya lê, para suporte", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      for (const [nome, who, esperado] of [["dono", A.owner, 0], ["recepção", A.reception, 0], ["sem permissões", noPerm, 0], ["equipe Naya", staff, 1]] as const) {
        await asRole({ user: who });
        expect(Number((await db.query("select count(*)::int as n from appointments where client_id = $1", [A.id])).rows[0].n), nome).toBe(esperado);
        expect(Number((await db.query("select count(*)::int as n from appointment_history where client_id = $1", [A.id])).rows[0].n), nome).toBe(esperado);
      }
    });
  });
  it("reservas de horário: com a Agenda ligada só quem tem 'agenda' as lê; desligada em on, só a equipe Naya", async () => {
    await tx(async () => {
      await asRole({ user: A.reception });
      expect(await count("select count(*)::int as n from booking_holds where client_id = $1", [A.id])).toBe(1);
      await asRole({ user: noPerm });
      expect(await count("select count(*)::int as n from booking_holds where client_id = $1", [A.id])).toBe(0);
      await asRole("postgres");
      await agendaOffOn(A);
      await asRole({ user: A.reception });
      expect(await count("select count(*)::int as n from booking_holds where client_id = $1", [A.id])).toBe(0);
      await asRole({ user: staff });
      expect(await count("select count(*)::int as n from booking_holds where client_id = $1", [A.id])).toBe(1);
    });
  });
  it("D2: com a Agenda desligada em on, a view contact_crm e as RPCs de métricas devolvem NEUTRO (a equipe Naya segue vendo, para suporte)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: A.reception }); // recepção lê contatos (conversas e agenda); o módulo desligado zera os fatos da Agenda
      const crm = (await db.query("select pipeline_stage, next_appointment_at from contact_crm where client_id = $1 and id = $2", [A.id, A.ids.contact])).rows[0];
      expect(crm.pipeline_stage).not.toBe("agendado");
      expect(crm.next_appointment_at).toBeNull();
      const summary = (await db.query("select public.panel_summary($1, now() - interval '30 days', now() + interval '30 days') as r", [A.id])).rows[0].r as { booked: number };
      expect(summary.booked).toBe(0);
      const series = await db.query("select * from public.report_series($1, now() - interval '30 days', now() + interval '30 days', 'day')", [A.id]);
      expect(series.rows.length).toBeGreaterThan(0); // as linhas do período seguem lá, só que zeradas
      expect(series.rows.reduce((t, r) => t + Number(r.booked), 0)).toBe(0);
      await asRole({ user: staff });
      const doStaff = (await db.query("select public.panel_summary($1, now() - interval '30 days', now() + interval '30 days') as r", [A.id])).rows[0].r as { booked: number };
      expect(doStaff.booked).toBe(1);
    });
  });
});

describe("ESCRITA direta em appointments com a Agenda desligada em on (bloqueada pelo M1)", () => {
  it("recepção, dono e equipe Naya NÃO inserem, alteram nem apagam (antes do M1 passavam)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      for (const [nome, who] of [["recepção", A.reception], ["dono", A.owner], ["equipe Naya", staff]] as const) {
        await asRole({ user: who });
        await denied(() => insertAppt(A));
        expect((await db.query("update appointments set status = 'confirmado' where id = $1", [A.ids.appointment])).rowCount, `${nome}: update`).toBe(0);
        expect((await db.query("delete from appointments where id = $1", [A.ids.appointment])).rowCount, `${nome}: delete`).toBe(0);
      }
      await asRole("postgres");
      expect(await nAppts(A)).toBe(1);
    });
  });
  it("membro sem a permissão 'agenda' não escreve (a RLS por permissão já funciona)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: noPerm });
      await denied(() => insertAppt(A));
      expect((await db.query("update appointments set status = 'confirmado' where client_id = $1", [A.id])).rowCount).toBe(0);
      expect((await db.query("delete from appointments where client_id = $1", [A.id])).rowCount).toBe(0);
    });
  });
  it("a RPC change_appointment (invoker) também é recusada, e nada muda (antes do M1 passava; desde o M3 ela nem enxerga a linha: NAO_ENCONTRADO em vez de SEM_PERMISSAO)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: A.reception });
      expect(await denied(() => db.query("select public.change_appointment($1, 'cancelado', null, 'teste')", [A.ids.appointment]))).toMatch(/SEM_PERMISSAO|NAO_ENCONTRADO/);
      expect(await denied(() => db.query("select public.change_appointment($1, null, $2)", [A.ids.appointment, when(8)]))).toMatch(/SEM_PERMISSAO|NAO_ENCONTRADO/);
      await asRole("postgres");
      expect((await db.query("select status from appointments where id = $1", [A.ids.appointment])).rows[0].status).toBe("marcado");
    });
  });
  it("o servidor (service_role) grava com o módulo desligado: ignora a RLS, e é o gate da aplicação que o protege", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole("service");
      expect((await insertAppt(A)).rowCount).toBe(1);
    });
  });
});

describe("efeitos indiretos de uma escrita que passa pelo servidor com a Agenda desligada em on", () => {
  it("o histórico do agendamento é gravado (appointments_track não consulta o módulo)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole("service");
      const id = String((await insertAppt(A)).rows[0].id);
      await asRole("postgres");
      expect(await count("select count(*)::int as n from appointment_history where appointment_id = $1 and action = 'criado'", [id])).toBe(1);
    });
  });
  it("as tarefas da Agenda que o gatilho enfileiraria entram canceladas (a fila já é protegida)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await db.query("update automations set active = true where client_id = $1 and kind in ('lembrete', 'confirmacao')", [A.id]);
      await asRole("service");
      const id = String((await insertAppt(A, 6)).rows[0].id);
      await asRole("postgres");
      const runs = (await db.query("select status, reason from automation_runs where appointment_id = $1", [id])).rows as { status: string; reason: string | null }[];
      expect(runs.length).toBeGreaterThan(0);
      expect(runs.every((r) => r.status === "cancelado" && r.reason === "modulo_desligado")).toBe(true);
    });
  });
  it("a indicação do contato NÃO avança e nenhuma recompensa é criada (M2: referrals_on_appointment respeita o módulo; antes do M2 avançava)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      const referrer = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Indicadora', '5511911112222') returning id", [A.id])).rows[0].id);
      const program = String((await db.query("insert into referral_programs (client_id, name, reward_type, reward_description, trigger) values ($1, 'Indique', 'brinde', 'Brinde', 'agendou') returning id", [A.id])).rows[0].id);
      const ref = String((await db.query("insert into referrers (client_id, program_id, contact_id, code) values ($1, $2, $3, $4) returning id", [A.id, program, referrer, "CARAC-1"])).rows[0].id);
      const indicado = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Indicado', '5511933334444') returning id", [A.id])).rows[0].id);
      await db.query("insert into referrals (client_id, program_id, referrer_id, referred_contact_id) values ($1, $2, $3, $4)", [A.id, program, ref, indicado]);
      await asRole("service");
      await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, $3, $4)", [A.id, indicado, when(5), when(5.05)]);
      await asRole("postgres");
      expect((await db.query("select status from referrals where referred_contact_id = $1", [indicado])).rows[0].status).toBe("lead");
      expect(await count("select count(*)::int as n from referral_rewards where client_id = $1 and beneficiary = 'indicador'", [A.id])).toBe(0);
    });
  });
});

describe("operações legítimas que atravessam a RLS por outro caminho (não podem quebrar no M1)", () => {
  it("delete_contact (definer) apaga o contato e seus agendamentos com a Agenda desligada", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: A.owner });
      await db.query("select public.delete_contact($1)", [A.ids.contact]);
      await asRole("postgres");
      expect(await nAppts(A)).toBe(0);
    });
  });
  it("apagar a empresa leva os agendamentos junto (cascata ignora a RLS)", async () => {
    await tx(async () => {
      const X = await company(db, "CX");
      await agendaOffOn(X);
      await db.query("delete from clients where id = $1", [X.id]);
      expect(await nAppts(X)).toBe(0);
    });
  });
});

describe("isolamento entre empresas permanece com a Agenda desligada em on", () => {
  it("recepção da A não lê, não escreve e não aponta para dados da B", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: A.reception });
      expect(await count("select count(*)::int as n from appointments where client_id = $1", [B.id])).toBe(0);
      await denied(() => insertAppt(B));
      expect((await db.query("update appointments set status = 'confirmado' where client_id = $1", [B.id])).rowCount).toBe(0);
      expect((await db.query("delete from appointments where client_id = $1", [B.id])).rowCount).toBe(0);
    });
  });
  it("o estado da A não afeta a B: a recepção da B continua escrevendo na própria empresa", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: B.reception });
      expect((await insertAppt(B)).rowCount).toBe(1);
    });
  });
});
