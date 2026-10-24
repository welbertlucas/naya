// M1 (avaliação B3): com a Agenda desligada ou vencida em enforcement = on, o banco recusa escritas DIRETAS em appointments
// (migração 20261214000007). Leitura NÃO muda (M3 não implementado). Banco de verdade (PGlite ou Supabase local).
//
// Matriz: papéis (dono, recepção, equipe Naya) x modos (off, shadow, on) x estado da Agenda (ligada, desligada, vencida) x comandos
// (INSERT, UPDATE, DELETE, change_appointment). Só "on" com a Agenda desligada ou vencida bloqueia.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let noPerm: string;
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
async function tx<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try { return await fn(); } finally { await db.query("rollback"); }
}
async function denied(p: () => Promise<unknown>): Promise<string> {
  await db.query("savepoint negado");
  try { return await rejects(p()); } finally { await db.query("rollback to savepoint negado"); }
}

type Mode = "off" | "shadow" | "on";
type Agenda = "ligada" | "desligada" | "vencida";
const setState = async (c: Company, mode: Mode, agenda: Agenda) => {
  await asRole("postgres");
  await db.query("update clients set module_enforcement = $2 where id = $1", [c.id, mode]);
  await db.query("update client_modules set status = $2, valid_until = $3 where client_id = $1 and module_key = 'agenda'",
    [c.id, agenda === "desligada" ? "disabled" : "enabled", agenda === "vencida" ? new Date(Date.now() - 86400000).toISOString() : null]);
};
const blocks = (mode: Mode, agenda: Agenda) => mode === "on" && agenda !== "ligada";

const DAY = 86400000;
let slot = 20;
const when = (days: number) => new Date(Date.now() + days * DAY).toISOString();
// Sem profissional: o horário não conflita com a fixture nem com os outros (a exclusão só vale com profissional).
const insertAppt = (c: Company) => {
  const d = ++slot;
  return db.query("insert into appointments (client_id, contact_id, offering_id, starts_at, ends_at) values ($1, $2, $3, $4, $5) returning id",
    [c.id, c.ids.contact, c.ids.offering, when(d), new Date(Date.parse(when(d)) + 3600000).toISOString()]);
};
const status = async (id: string) => String((await db.query("select status from appointments where id = $1", [id])).rows[0]?.status);
const count = async (sql: string, params: unknown[]) => Number((await db.query(sql, params)).rows[0].n);

const ROLES = (): [string, Role][] => [["recepção", { user: A.reception }], ["dono", { user: A.owner }], ["equipe Naya", { user: staff }]];
const MODES: Mode[] = ["off", "shadow", "on"];
const AGENDAS: Agenda[] = ["ligada", "desligada", "vencida"];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "MA");
  B = await company(db, "MB");
  noPerm = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [noPerm, `sem-perm-${noPerm.slice(0, 8)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms) values ($1, 'Sem permissões', '{}') returning id", [A.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Sem permissões')", [A.id, noPerm, role]);
  staff = await staffUser(db);
}, 60000);
afterAll(async () => db?.close());

describe("as policies novas", () => {
  it("são três, restritivas, uma por comando de escrita, só para authenticated; nenhuma policy existente mudou de natureza", async () => {
    const r = (await db.query(`select policyname, permissive, cmd, roles::text as roles from pg_policies where schemaname = 'public' and tablename = 'appointments' order by policyname`)).rows;
    const novas = r.filter((p) => String(p.policyname).startsWith("agenda ativa"));
    expect(r.filter((p) => p.policyname === "agenda: leitura por permissão e módulo").map((p) => [p.permissive, p.cmd])).toEqual([["RESTRICTIVE", "SELECT"]]); // M3, testada em f57-m3-leitura-agenda
    expect(novas.map((p) => [p.policyname, p.permissive, p.cmd])).toEqual([
      ["agenda ativa: alterar", "RESTRICTIVE", "UPDATE"],
      ["agenda ativa: apagar", "RESTRICTIVE", "DELETE"],
      ["agenda ativa: inserir", "RESTRICTIVE", "INSERT"],
    ]);
    expect(novas.every((p) => String(p.roles).includes("authenticated"))).toBe(true);
    // As que já existiam continuam permissivas: "ver" (SELECT) e "alterar" (ALL).
    const antigas = r.filter((p) => !String(p.policyname).startsWith("agenda ativa") && p.policyname !== "agenda: leitura por permissão e módulo");
    expect(antigas.map((p) => [p.policyname, p.permissive, p.cmd])).toEqual([["alterar", "PERMISSIVE", "ALL"], ["ver", "PERMISSIVE", "SELECT"]]);
  });
});

describe("matriz: papel x modo x estado da Agenda x comando", () => {
  for (const mode of MODES) {
    for (const agenda of AGENDAS) {
      const bloqueia = blocks(mode, agenda);
      it(`${mode} + Agenda ${agenda}: INSERT, UPDATE, DELETE e change_appointment ${bloqueia ? "são recusados" : "passam"} para recepção, dono e equipe Naya`, async () => {
        await tx(async () => {
          await setState(A, mode, agenda);
          await asRole("postgres");
          // O alvo é escolhido sem RLS: desde o M3 quem não lê a Agenda (desligada em on) nem enxerga a linha.
          const alvoFixo = String((await db.query("select id from appointments where client_id = $1 order by created_at limit 1", [A.id])).rows[0].id);
          for (const [nome, who] of ROLES()) {
            await asRole(who);
            const alvo = alvoFixo;
            if (bloqueia) {
              await denied(() => insertAppt(A));
              expect((await db.query("update appointments set status = 'confirmado' where id = $1", [alvo])).rowCount, `${nome}: update`).toBe(0);
              expect((await db.query("delete from appointments where id = $1", [alvo])).rowCount, `${nome}: delete`).toBe(0);
              expect(await denied(() => db.query("select public.change_appointment($1, 'cancelado', null, 'teste')", [alvo])), `${nome}: rpc`).toMatch(/SEM_PERMISSAO|NAO_ENCONTRADO/); // desde o M3 a RPC nem enxerga a linha (leitura bloqueada) e responde NAO_ENCONTRADO
              expect(await denied(() => db.query("select public.change_appointment($1, null, $2)", [alvo, when(40)])), `${nome}: rpc remarcar`).toMatch(/SEM_PERMISSAO|NAO_ENCONTRADO/);
              await asRole("postgres"); // sem RLS: desde o M3 quem não lê a Agenda nem enxerga a linha para conferir
              expect(await status(alvo), `${nome}: nada mudou`).toBe("marcado");
            } else {
              const novo = String((await insertAppt(A)).rows[0].id);
              expect((await db.query("update appointments set status = 'confirmado' where id = $1", [novo])).rowCount, `${nome}: update`).toBe(1);
              await db.query("select public.change_appointment($1, 'cancelado', null, 'teste')", [novo]);
              expect(await status(novo), `${nome}: rpc`).toBe("cancelado");
              await db.query("select public.change_appointment($1, null, $2)", [novo, when(41)]);
              expect(await status(novo), `${nome}: rpc remarcar`).toBe("marcado");
              expect((await db.query("delete from appointments where id = $1", [novo])).rowCount, `${nome}: delete`).toBe(1);
            }
          }
        });
      });
    }
  }
});

describe("o que já era recusado continua recusado, e o resto não mudou", () => {
  it("membro sem a permissão 'agenda' continua sem escrever, mesmo com a Agenda ligada", async () => {
    await tx(async () => {
      await setState(A, "on", "ligada");
      await asRole({ user: noPerm });
      await denied(() => insertAppt(A));
      expect((await db.query("update appointments set status = 'confirmado' where client_id = $1", [A.id])).rowCount).toBe(0);
      expect((await db.query("delete from appointments where client_id = $1", [A.id])).rowCount).toBe(0);
    });
  });
  it("LEITURA (mudou no M3, ver f57-m3-leitura-agenda): com a Agenda desligada em on só a equipe Naya lê", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      for (const [nome, who, esperado] of [["dono", A.owner, 0], ["recepção", A.reception, 0], ["sem permissões", noPerm, 0], ["equipe Naya", staff, 1]] as const) {
        await asRole({ user: who });
        expect(await count("select count(*)::int as n from appointments where client_id = $1", [A.id]), nome).toBe(esperado);
        expect(await count("select count(*)::int as n from appointment_history where client_id = $1", [A.id]), nome).toBe(esperado);
      }
    });
  });
  it("a mudança de estado vale na hora: ligar a Agenda libera, desligar bloqueia, sem cache", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      await asRole({ user: A.reception });
      await denied(() => insertAppt(A));
      await setState(A, "on", "ligada");
      await asRole({ user: A.reception });
      expect((await insertAppt(A)).rowCount).toBe(1);
      await setState(A, "on", "desligada");
      await asRole({ user: A.reception });
      await denied(() => insertAppt(A));
    });
  });
});

describe("o que NÃO pode ser bloqueado (servidor, gatilhos e funções definer)", () => {
  it("service_role grava com a Agenda desligada em on, e os gatilhos rodam: histórico, created_by_name e tarefas canceladas", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      await db.query("update automations set active = true where client_id = $1 and kind in ('lembrete', 'confirmacao')", [A.id]);
      await asRole("service");
      const id = String((await insertAppt(A)).rows[0].id);
      await asRole("postgres");
      expect(await count("select count(*)::int as n from appointment_history where appointment_id = $1 and action = 'criado'", [id])).toBe(1);
      expect((await db.query("select created_by_name from appointments where id = $1", [id])).rows[0].created_by_name).not.toBeNull(); // o gatilho atualiza a própria linha
      const runs = (await db.query("select status, reason from automation_runs where appointment_id = $1", [id])).rows as { status: string; reason: string | null }[];
      expect(runs.length).toBeGreaterThan(0);
      expect(runs.every((r) => r.status === "cancelado" && r.reason === "modulo_desligado")).toBe(true);
    });
  });
  it("service_role altera e apaga com a Agenda desligada em on (detecção de falta, remarcação e cancelamento pelo chat)", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      await asRole("service");
      expect((await db.query("update appointments set status = 'faltou' where id = $1", [A.ids.appointment])).rowCount).toBe(1);
      expect((await db.query("delete from appointments where id = $1", [A.ids.appointment])).rowCount).toBe(1);
    });
  });
  it("delete_contact (definer) apaga o contato e seus agendamentos, e merge_contacts (definer) move os agendamentos, com a Agenda desligada em on", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      const dup = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Duplicada', '5511955556666') returning id", [A.id])).rows[0].id);
      const apptDup = String((await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, $3, $4) returning id", [A.id, dup, when(70), when(70.05)])).rows[0].id);
      await asRole({ user: A.owner });
      await db.query("select public.merge_contacts($1, $2, '{}'::jsonb)", [A.ids.contact, dup]);
      await asRole("postgres");
      expect(String((await db.query("select contact_id from appointments where id = $1", [apptDup])).rows[0]?.contact_id ?? "")).toBe(A.ids.contact);
      await asRole({ user: A.owner });
      await db.query("select public.delete_contact($1)", [A.ids.contact]);
      await asRole("postgres");
      expect(await count("select count(*)::int as n from appointments where client_id = $1", [A.id])).toBe(0);
    });
  });
  it("apagar a empresa leva os agendamentos junto (cascata ignora a RLS)", async () => {
    await tx(async () => {
      const X = await company(db, "MX");
      await setState(X, "on", "desligada");
      await db.query("delete from clients where id = $1", [X.id]);
      expect(await count("select count(*)::int as n from appointments where client_id = $1", [X.id])).toBe(0);
    });
  });
});

describe("efeitos indiretos de uma escrita que passa pelo servidor com a Agenda desligada (M2: o gatilho de indicações respeita o módulo)", () => {
  it("a indicação do contato NÃO avança: referrals_on_appointment (definer) passou a consultar o módulo (antes do M2 avançava)", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      const referrer = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Indicadora', '5511911112222') returning id", [A.id])).rows[0].id);
      const program = String((await db.query("insert into referral_programs (client_id, name, reward_type, reward_description, trigger) values ($1, 'Indique', 'brinde', 'Brinde', 'agendou') returning id", [A.id])).rows[0].id);
      const ref = String((await db.query("insert into referrers (client_id, program_id, contact_id, code) values ($1, $2, $3, $4) returning id", [A.id, program, referrer, "M1-1"])).rows[0].id);
      const indicado = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Indicado', '5511933334444') returning id", [A.id])).rows[0].id);
      await db.query("insert into referrals (client_id, program_id, referrer_id, referred_contact_id) values ($1, $2, $3, $4)", [A.id, program, ref, indicado]);
      await asRole("service");
      await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, $3, $4)", [A.id, indicado, when(5), when(5.05)]);
      await asRole("postgres");
      expect((await db.query("select status from referrals where referred_contact_id = $1", [indicado])).rows[0].status).toBe("lead");
    });
  });
});

describe("isolamento entre empresas", () => {
  it("a Agenda desligada da A não afeta a B (B em on com a Agenda ligada, e B em off com ela desligada, seguem escrevendo)", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      await setState(B, "on", "ligada");
      await asRole({ user: B.reception });
      expect((await insertAppt(B)).rowCount).toBe(1);
      await setState(B, "off", "desligada");
      await asRole({ user: B.reception });
      expect((await insertAppt(B)).rowCount).toBe(1);
    });
  });
  it("a Agenda desligada da B bloqueia só a B: a recepção da A (Agenda ligada) escreve, e nenhuma das duas escreve na outra", async () => {
    await tx(async () => {
      await setState(B, "on", "desligada");
      await setState(A, "on", "ligada");
      await asRole({ user: A.reception });
      expect((await insertAppt(A)).rowCount).toBe(1);
      await denied(() => insertAppt(B)); // outra empresa: a RLS por empresa já recusava
      expect((await db.query("update appointments set status = 'confirmado' where client_id = $1", [B.id])).rowCount).toBe(0);
      expect(await count("select count(*)::int as n from appointments where client_id = $1", [B.id])).toBe(0);
    });
  });
});

describe("rollback", () => {
  it("remover as três policies devolve o comportamento anterior: a escrita volta a passar com a Agenda desligada em on", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      await asRole({ user: A.reception });
      await denied(() => insertAppt(A));
      await asRole("postgres");
      await db.query('drop policy "agenda ativa: inserir" on public.appointments');
      await db.query('drop policy "agenda ativa: alterar" on public.appointments');
      await db.query('drop policy "agenda ativa: apagar" on public.appointments');
      await db.query('drop policy "agenda: leitura por permissão e módulo" on public.appointments'); // a leitura (M3) tem o próprio rollback; aqui isola-se o da escrita (M1)
      await asRole({ user: A.reception });
      expect((await insertAppt(A)).rowCount).toBe(1);
      const alvo = String((await db.query("select id from appointments where client_id = $1 limit 1", [A.id])).rows[0].id);
      expect((await db.query("update appointments set status = 'confirmado' where id = $1", [alvo])).rowCount).toBe(1);
      expect((await db.query("delete from appointments where id = $1", [alvo])).rowCount).toBe(1);
    });
  });
});
