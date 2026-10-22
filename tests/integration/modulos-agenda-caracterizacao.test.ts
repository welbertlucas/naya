// M0 (avaliação B3): CARACTERIZAÇÃO do que o banco permite hoje com a Agenda desligada em `on`.
//
// Isto NÃO é a regra desejada: é o retrato do comportamento atual, para que qualquer mudança futura (M1, M2, M3) apareça como diferença
// explícita e revisada. Os pontos marcados com "M1-ALVO" são os que o M1 deve mudar (escrita direta em `appointments`); os marcados com
// "LEITURA" são o residual de leitura aceito provisoriamente (M3 não implementado). Nenhuma lógica de produção é alterada por este arquivo.
//
// Estado do módulo é decidido por module_state/module_allowed (servidor); as policies de RLS NÃO o consultam. Por isso o resultado abaixo
// é o mesmo em off, shadow e on, e com a Agenda ligada ou desligada.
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

describe("LEITURA com a Agenda desligada em on (residual aceito provisoriamente)", () => {
  it("dono, recepção, membro sem permissões e equipe Naya leem os agendamentos da própria empresa", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      for (const [nome, who] of [["dono", A.owner], ["recepção", A.reception], ["sem permissões", noPerm], ["equipe Naya", staff]] as const) {
        await asRole({ user: who });
        expect(Number((await db.query("select count(*)::int as n from appointments where client_id = $1", [A.id])).rows[0].n), nome).toBe(1);
        expect(Number((await db.query("select count(*)::int as n from appointment_history where client_id = $1", [A.id])).rows[0].n), nome).toBe(1);
      }
    });
  });
  it("a permissão 'agenda' só vale para as reservas de horário: o membro sem permissões não as lê", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: A.reception });
      expect(await count("select count(*)::int as n from booking_holds where client_id = $1", [A.id])).toBe(1);
      await asRole({ user: noPerm });
      expect(await count("select count(*)::int as n from booking_holds where client_id = $1", [A.id])).toBe(0);
    });
  });
  it("a view contact_crm (invoker) e as RPCs de métricas continuam devolvendo dados da Agenda", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: noPerm });
      const crm = (await db.query("select pipeline_stage, next_appointment_at from contact_crm where client_id = $1 and id = $2", [A.id, A.ids.contact])).rows[0];
      expect(crm.pipeline_stage).toBe("agendado");
      expect(crm.next_appointment_at).not.toBeNull();
      const summary = (await db.query("select public.panel_summary($1, now() - interval '30 days', now() + interval '30 days') as r", [A.id])).rows[0].r as { booked: number };
      expect(summary.booked).toBe(1); // o agendamento da fixture aparece nos números, mesmo com a Agenda desligada
      const series = await db.query("select * from public.report_series($1, now() - interval '30 days', now() + interval '30 days', 'day')", [A.id]);
      expect(series.rows.length).toBeGreaterThan(0);
    });
  });
});

describe("ESCRITA direta em appointments com a Agenda desligada em on (M1-ALVO)", () => {
  it("recepção insere, altera e apaga; o dono e a equipe Naya também", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      for (const [nome, who] of [["recepção", A.reception], ["dono", A.owner], ["equipe Naya", staff]] as const) {
        await asRole({ user: who });
        const ins = await insertAppt(A);
        expect(ins.rowCount, `${nome}: insert`).toBe(1);
        const id = String(ins.rows[0].id);
        expect((await db.query("update appointments set status = 'confirmado' where id = $1", [id])).rowCount, `${nome}: update`).toBe(1);
        expect((await db.query("delete from appointments where id = $1", [id])).rowCount, `${nome}: delete`).toBe(1);
      }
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
  it("a RPC change_appointment (invoker) também passa: remarca e cancela como a recepção", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: A.reception });
      await db.query("select public.change_appointment($1, 'cancelado', null, 'teste')", [A.ids.appointment]);
      expect((await db.query("select status from appointments where id = $1", [A.ids.appointment])).rows[0].status).toBe("cancelado");
      await db.query("select public.change_appointment($1, null, $2)", [A.ids.appointment, when(8)]);
      expect((await db.query("select status from appointments where id = $1", [A.ids.appointment])).rows[0].status).toBe("marcado");
    });
  });
  it("o resultado é o mesmo em off, shadow e on, e com a Agenda ligada ou desligada: a RLS não consulta o módulo", async () => {
    await tx(async () => {
      for (const mode of ["off", "shadow", "on"]) {
        for (const status of ["enabled", "disabled"] as const) {
          await asRole("postgres");
          await setEnforcement(A, mode);
          await setAgenda(A, status);
          await asRole({ user: A.reception });
          expect((await insertAppt(A, 9)).rowCount, `${mode}/${status}`).toBe(1);
        }
      }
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

describe("efeitos indiretos de uma escrita direta com a Agenda desligada em on", () => {
  it("o histórico do agendamento é gravado (appointments_track não consulta o módulo)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await asRole({ user: A.reception });
      const id = String((await insertAppt(A)).rows[0].id);
      await asRole("postgres");
      expect(await count("select count(*)::int as n from appointment_history where appointment_id = $1 and action = 'criado'", [id])).toBe(1);
    });
  });
  it("as tarefas da Agenda que o gatilho enfileiraria entram canceladas (a fila já é protegida)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      await db.query("update automations set active = true where client_id = $1 and kind in ('lembrete', 'confirmacao')", [A.id]);
      await asRole({ user: A.reception });
      const id = String((await insertAppt(A, 6)).rows[0].id);
      await asRole("postgres");
      const runs = (await db.query("select status, reason from automation_runs where appointment_id = $1", [id])).rows as { status: string; reason: string | null }[];
      expect(runs.length).toBeGreaterThan(0);
      expect(runs.every((r) => r.status === "cancelado" && r.reason === "modulo_desligado")).toBe(true);
    });
  });
  it("a indicação do contato avança e a recompensa é criada (referrals_on_appointment não consulta o módulo)", async () => {
    await tx(async () => {
      await agendaOffOn(A);
      const referrer = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Indicadora', '5511911112222') returning id", [A.id])).rows[0].id);
      const program = String((await db.query("insert into referral_programs (client_id, name, reward_type, reward_description, trigger) values ($1, 'Indique', 'brinde', 'Brinde', 'agendou') returning id", [A.id])).rows[0].id);
      const ref = String((await db.query("insert into referrers (client_id, program_id, contact_id, code) values ($1, $2, $3, $4) returning id", [A.id, program, referrer, "CARAC-1"])).rows[0].id);
      const indicado = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Indicado', '5511933334444') returning id", [A.id])).rows[0].id);
      await db.query("insert into referrals (client_id, program_id, referrer_id, referred_contact_id) values ($1, $2, $3, $4)", [A.id, program, ref, indicado]);
      await asRole({ user: A.reception });
      await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, $3, $4)", [A.id, indicado, when(5), when(5.05)]);
      await asRole("postgres");
      expect((await db.query("select status from referrals where referred_contact_id = $1", [indicado])).rows[0].status).toBe("agendou");
      expect(await count("select count(*)::int as n from referral_rewards where client_id = $1 and beneficiary = 'indicador'", [A.id])).toBe(1);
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
