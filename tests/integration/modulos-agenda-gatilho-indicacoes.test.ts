// M2 (avaliação B3): o gatilho de indicações (referrals_on_appointment, SECURITY DEFINER) respeita o estado da Agenda (migração 20261214000008).
// Semântica: off e Agenda ligada, nada muda; shadow não muda e registra o bloqueio hipotético; on com a Agenda desligada ou vencida IGNORA, sem erro
// (a indicação não se move e nenhuma recompensa é criada), e não retroage. appointments_track (histórico) NÃO muda: é trilha de auditoria.
// Banco de verdade (PGlite ou Supabase local).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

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
const MODES: Mode[] = ["off", "shadow", "on"];
const AGENDAS: Agenda[] = ["ligada", "desligada", "vencida"];

const DAY = 86400000;
const when = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const count = async (sql: string, params: unknown[]) => Number((await db.query(sql, params)).rows[0].n);

// Uma indicação em andamento na empresa c: quem indicou, o programa (recompensa ao agendar ou ao comparecer) e o indicado.
async function scenario(c: Company, trigger: "agendou" | "compareceu" = "agendou") {
  const tag = randomUUID().slice(0, 8);
  const phone = () => `55119${Math.floor(Math.random() * 90000000 + 10000000)}`;
  const referrer = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Indicadora', $2) returning id", [c.id, phone()])).rows[0].id);
  const program = String((await db.query("insert into referral_programs (client_id, name, reward_type, reward_description, trigger) values ($1, 'Indique', 'brinde', 'Brinde', $2) returning id", [c.id, trigger])).rows[0].id);
  const ref = String((await db.query("insert into referrers (client_id, program_id, contact_id, code) values ($1, $2, $3, $4) returning id", [c.id, program, referrer, `M2-${tag.toUpperCase()}`])).rows[0].id);
  const indicado = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Indicado', $2) returning id", [c.id, phone()])).rows[0].id);
  const referral = String((await db.query("insert into referrals (client_id, program_id, referrer_id, referred_contact_id) values ($1, $2, $3, $4) returning id", [c.id, program, ref, indicado])).rows[0].id);
  return { indicado, referral };
}
const refStatus = async (id: string) => String((await db.query("select status from referrals where id = $1", [id])).rows[0].status);
const rewards = (c: Company) => count("select count(*)::int as n from referral_rewards where client_id = $1 and beneficiary = 'indicador'", [c.id]);
const shadowEvents = (c: Company) => count("select count(*)::int as n from client_module_events where client_id = $1 and action = 'shadow_block' and reason = 'trigger:referrals_on_appointment'", [c.id]);
const book = (c: Company, contact: string, days = 5) =>
  db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, $3, $4) returning id", [c.id, contact, when(days), when(days + 0.05)]);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "NA");
  B = await company(db, "NB");
}, 60000);
afterAll(async () => db?.close());

describe("matriz: modo x estado da Agenda (escrita do servidor ao agendar)", () => {
  for (const mode of MODES) {
    for (const agenda of AGENDAS) {
      const bloqueia = blocks(mode, agenda);
      it(`${mode} + Agenda ${agenda}: a indicação ${bloqueia ? "NÃO se move e a recompensa não é criada" : "avança e a recompensa é criada"}${mode === "shadow" && agenda !== "ligada" ? "; registra o bloqueio hipotético" : ""}`, async () => {
        await tx(async () => {
          await setState(A, mode, agenda);
          const { indicado, referral } = await scenario(A);
          await asRole("service");
          expect((await book(A, indicado)).rowCount, "o agendamento é gravado em qualquer caso").toBe(1);
          await asRole("postgres");
          expect(await refStatus(referral)).toBe(bloqueia ? "lead" : "agendou");
          expect(await rewards(A)).toBe(bloqueia ? 0 : 1);
          expect(await shadowEvents(A)).toBe(mode === "shadow" && agenda !== "ligada" ? 1 : 0);
          expect(await count("select count(*)::int as n from appointments where contact_id = $1", [indicado]), "o agendamento existe").toBe(1);
        });
      });
    }
  }
});

describe("comparecimento e não retroatividade", () => {
  it("on + Agenda desligada: mudar o status para 'compareceu' também é ignorado (programa que recompensa no comparecimento)", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      const { indicado, referral } = await scenario(A, "compareceu");
      await asRole("service");
      const id = String((await book(A, indicado)).rows[0].id);
      await db.query("update appointments set status = 'compareceu' where id = $1", [id]);
      await asRole("postgres");
      expect(await refStatus(referral)).toBe("lead");
      expect(await rewards(A)).toBe(0);
    });
  });
  it("religar a Agenda NÃO refaz o que foi ignorado, mas uma mudança de status posterior volta a mover a indicação", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      const { indicado, referral } = await scenario(A, "compareceu");
      await asRole("service");
      const id = String((await book(A, indicado)).rows[0].id);
      await asRole("postgres");
      await setState(A, "on", "ligada");
      expect(await refStatus(referral), "nada retroage sozinho").toBe("lead");
      await asRole("service");
      await db.query("update appointments set status = 'compareceu' where id = $1", [id]);
      await asRole("postgres");
      expect(await refStatus(referral)).toBe("compareceu");
      expect(await rewards(A)).toBe(1);
    });
  });
});

describe("não interrompe o que é legítimo: exclusões e cascatas", () => {
  it("on + Agenda desligada: apagar agendamento, apagar contato (delete_contact) e mesclar contatos seguem funcionando", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      const { indicado } = await scenario(A);
      await asRole("service");
      const id = String((await book(A, indicado)).rows[0].id);
      expect((await db.query("delete from appointments where id = $1", [id])).rowCount).toBe(1);
      await asRole("postgres");
      await asRole({ user: A.owner });
      await db.query("select public.delete_contact($1)", [indicado]);
      await asRole("postgres");
      expect(await count("select count(*)::int as n from contacts where id = $1", [indicado])).toBe(0);
    });
  });
  it("on + Agenda desligada: apagar a empresa com indicações e agendamentos leva tudo junto, sem erro do gatilho", async () => {
    await tx(async () => {
      const X = await company(db, "NX");
      await setState(X, "on", "desligada");
      const { indicado } = await scenario(X);
      await asRole("service");
      await book(X, indicado);
      await asRole("postgres");
      await db.query("delete from clients where id = $1", [X.id]);
      expect(await count("select count(*)::int as n from referrals where client_id = $1", [X.id])).toBe(0);
      expect(await count("select count(*)::int as n from appointments where client_id = $1", [X.id])).toBe(0);
    });
  });
  it("o gatilho não dispara em DELETE: apagar agendamentos com a Agenda desligada nunca chama a verificação do módulo", async () => {
    const t = (await db.query("select tgtype, pg_get_triggerdef(oid) as def from pg_trigger where tgname = 'appointments_referrals'")).rows[0];
    expect(String(t.def)).toMatch(/AFTER INSERT OR UPDATE OF status ON public\.appointments/);
    expect(String(t.def)).not.toMatch(/DELETE/);
  });
});

describe("quem escreve: authenticated, service_role e funções privilegiadas", () => {
  it("authenticated com a Agenda ligada em on: o gatilho (definer) move a indicação normalmente", async () => {
    await tx(async () => {
      await setState(A, "on", "ligada");
      const { indicado, referral } = await scenario(A);
      await asRole({ user: A.reception });
      await book(A, indicado);
      await asRole("postgres");
      expect(await refStatus(referral)).toBe("agendou");
    });
  });
  it("authenticated com a Agenda desligada em on: a escrita é recusada pelo M1 e a indicação não se move (duas camadas)", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      const { indicado, referral } = await scenario(A);
      await asRole({ user: A.reception });
      await denied(() => book(A, indicado));
      await asRole("postgres");
      expect(await refStatus(referral)).toBe("lead");
      expect(await count("select count(*)::int as n from appointments where contact_id = $1", [indicado])).toBe(0);
    });
  });
  it("a equipe Naya também fica sujeita: com a Agenda desligada em on ela não escreve, e nada se move", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      const { indicado, referral } = await scenario(A);
      const staff = randomUUID();
      await db.query("insert into auth.users (id, email) values ($1, $2)", [staff, `eq-${staff.slice(0, 8)}@naya.test`]);
      await db.query("insert into naya_staff (user_id) values ($1)", [staff]);
      await asRole({ user: staff });
      await denied(() => book(A, indicado));
      await asRole("postgres");
      expect(await refStatus(referral)).toBe("lead");
    });
  });
  it("as funções do gatilho continuam sem EXECUTE para anon e authenticated", async () => {
    const r = await db.query(`select
      has_function_privilege('anon', 'public.referrals_on_appointment()', 'execute') as an,
      has_function_privilege('authenticated', 'public.referrals_on_appointment()', 'execute') as au,
      has_function_privilege('authenticated', 'public.appointments_track()', 'execute') as tr`);
    expect(r.rows[0]).toEqual({ an: false, au: false, tr: false });
  });
});

describe("appointments_track (histórico) não muda: é trilha de auditoria", () => {
  it("on + Agenda desligada: uma escrita do servidor ainda grava o histórico do agendamento", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      await asRole("service");
      const id = String((await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, $3, $4) returning id", [A.id, A.ids.contact, when(6), when(6.05)])).rows[0].id);
      await asRole("postgres");
      expect(await count("select count(*)::int as n from appointment_history where appointment_id = $1 and action = 'criado'", [id])).toBe(1);
    });
  });
});

describe("shadow: o registro do bloqueio hipotético", () => {
  it("duas escritas seguidas na mesma hora geram um só evento (limite de 1 por hora por contexto)", async () => {
    await tx(async () => {
      await setState(A, "shadow", "desligada");
      const a = await scenario(A);
      const b = await scenario(A);
      await asRole("service");
      await book(A, a.indicado, 5);
      await book(A, b.indicado, 6);
      await asRole("postgres");
      expect(await shadowEvents(A)).toBe(1);
      expect(await refStatus(a.referral)).toBe("agendou"); // shadow não bloqueia nada
    });
  });
});

describe("isolamento entre empresas", () => {
  it("a Agenda desligada da A (on) não impede a indicação da B (Agenda ligada) e vice-versa", async () => {
    await tx(async () => {
      await setState(A, "on", "desligada");
      await setState(B, "on", "ligada");
      const sa = await scenario(A);
      const sb = await scenario(B);
      await asRole("service");
      await book(A, sa.indicado);
      await book(B, sb.indicado);
      await asRole("postgres");
      expect(await refStatus(sa.referral)).toBe("lead");
      expect(await refStatus(sb.referral)).toBe("agendou");
      expect(await rewards(B)).toBe(1);
      expect(await rewards(A)).toBe(0);
    });
  });
  it("o evento do shadow é gravado na empresa certa, e a outra não ganha nenhum", async () => {
    await tx(async () => {
      await setState(A, "shadow", "desligada");
      await setState(B, "shadow", "ligada");
      const sa = await scenario(A);
      const sb = await scenario(B);
      await asRole("service");
      await book(A, sa.indicado);
      await book(B, sb.indicado);
      await asRole("postgres");
      expect(await shadowEvents(A)).toBe(1);
      expect(await shadowEvents(B)).toBe(0);
    });
  });
});

describe("rollback", () => {
  it("recriar a função com o texto original (20261001000001_campanhas.sql) devolve o comportamento anterior: on + Agenda desligada volta a mover a indicação", async () => {
    const original = /create or replace function public\.referrals_on_appointment\(\)[\s\S]*?end \$\$;/.exec(
      readFileSync(join(process.cwd(), "supabase", "migrations", "20261001000001_campanhas.sql"), "utf8"))![0];
    await tx(async () => {
      await setState(A, "on", "desligada");
      const s1 = await scenario(A);
      await asRole("service");
      await book(A, s1.indicado);
      await asRole("postgres");
      expect(await refStatus(s1.referral)).toBe("lead"); // com o M2
      await db.query(original);
      const s2 = await scenario(A);
      await asRole("service");
      await book(A, s2.indicado, 7);
      await asRole("postgres");
      expect(await refStatus(s2.referral)).toBe("agendou"); // sem o M2
      expect(await count("select count(*)::int as n from pg_trigger where tgname = 'appointments_referrals'", [])).toBe(1);
    });
  });
});
