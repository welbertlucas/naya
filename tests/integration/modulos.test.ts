// Módulos por empresa (migração 20261214000004): estado, enforcement, vencimento, quem pode consultar o quê e quem pode escrever.
// Regras: linha ausente = habilitado; off e shadow nunca bloqueiam; on bloqueia módulo desabilitado ou vencido (valid_until <= now()).
// A decisão interna (module_*) só roda para o servidor; o app consulta por can_use_module/disabled_modules, que só respondem sobre a própria empresa.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, openPgliteBefore, rejects, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

const MIGRATION = "20261214000004_modulos_por_empresa.sql";
let db: TestDb;
let A: Company;
let B: Company;
let staff: string;

type Role = "postgres" | "service" | { user: string };
type Switch = (who: Role) => Promise<void>;

// Tudo numa transação desfeita no fim: o preparo roda como dono do banco, depois troca para o papel que está sendo testado.
async function tx<T>(fn: (as: Switch) => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    return await fn(async (who) => {
      await db.query("reset role");
      if (who === "postgres") return;
      if (who === "service") {
        await db.query("select set_config('request.jwt.claims', '', true)");
        await db.query("set local role service_role");
        return;
      }
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.user, role: "authenticated" })]);
      await db.query("set local role authenticated");
    });
  } finally {
    await db.query("rollback");
  }
}

const setEnforcement = (c: Company, mode: string) => db.query("update clients set module_enforcement = $2 where id = $1", [c.id, mode]);
const setModule = (c: Company, status: string, validUntil: string | null = null) =>
  db.query("update client_modules set status = $3, valid_until = " + (validUntil ?? "null") + " where client_id = $1 and module_key = $2", [c.id, "agenda", status]);
const allowed = async (c: Company) => (await db.query("select public.module_allowed($1, 'agenda') as ok", [c.id])).rows[0].ok;
const state = async (c: Company) => (await db.query("select public.module_state($1, 'agenda') as s", [c.id])).rows[0].s;
const canUse = async (c: Company) => (await db.query("select public.can_use_module($1, 'agenda') as ok", [c.id])).rows[0].ok;
const disabledList = async (c: Company) => (await db.query("select public.disabled_modules($1) as l", [c.id])).rows[0].l as string[];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "MA");
  B = await company(db, "MB");
  staff = await staffUser(db);
}, 60000);
afterAll(async () => db?.close());

describe("Disponibilidade efetiva do módulo (decisão interna, como o servidor a usa)", () => {
  it("empresa nova nasce com enforcement 'off' e a Agenda habilitada", async () => {
    const r = (await db.query("select c.module_enforcement as e, m.status, m.source from clients c join client_modules m on m.client_id = c.id where c.id = $1 and m.module_key = 'agenda'", [A.id])).rows;
    expect(r).toEqual([{ e: "off", status: "enabled", source: "override" }]);
  });

  it("enforcement 'off': o módulo desabilitado e o vencido continuam permitidos", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "off");
      await setModule(A, "disabled");
      await as("service");
      expect(await allowed(A)).toBe(true);
      expect(await state(A)).toBe("allowed");
    });
    await tx(async (as) => {
      await setEnforcement(A, "off");
      await setModule(A, "enabled", "now() - interval '1 day'");
      await as("service");
      expect(await allowed(A)).toBe(true);
    });
  });

  it("enforcement 'shadow': nada é bloqueado, nem módulo desabilitado nem vencido, mas o estado indica o bloqueio hipotético", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "shadow");
      await setModule(A, "disabled");
      await as("service");
      expect(await allowed(A)).toBe(true);
      expect(await state(A)).toBe("shadow_blocked");
    });
    await tx(async (as) => {
      await setEnforcement(A, "shadow");
      await setModule(A, "enabled", "now() - interval '1 day'");
      await as("service");
      expect(await allowed(A)).toBe(true);
      expect(await state(A)).toBe("shadow_blocked");
    });
  });

  it("enforcement 'on': bloqueia módulo desabilitado", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      await as("service");
      expect(await allowed(A)).toBe(false);
      expect(await state(A)).toBe("blocked");
    });
  });

  it("enforcement 'on': bloqueia módulo vencido (status continua 'enabled' e não é alterado pelo vencimento)", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "enabled", "now() - interval '1 second'");
      await as("service");
      expect(await allowed(A)).toBe(false);
      await as("postgres");
      expect((await db.query("select status from client_modules where client_id = $1 and module_key = 'agenda'", [A.id])).rows[0].status).toBe("enabled");
    });
  });

  it("enforcement 'on': validade futura e validade nula permitem", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "enabled", "now() + interval '1 day'");
      await as("service");
      expect(await allowed(A)).toBe(true);
    });
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "enabled", null);
      await as("service");
      expect(await allowed(A)).toBe(true);
    });
  });

  it("o limite é valid_until <= now(): vencimento igual ao instante atual já está vencido", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "enabled", "now()");
      await as("service");
      expect(await allowed(A)).toBe(false);
    });
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "enabled", "now() + interval '1 microsecond'");
      await as("service");
      expect(await allowed(A)).toBe(true);
    });
  });

  it("linha ausente = habilitado (também em 'on'), e módulo que nunca foi cadastrado também", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await db.query("delete from client_modules where client_id = $1", [A.id]);
      await as("service");
      expect(await allowed(A)).toBe(true);
      expect((await db.query("select public.module_allowed($1, 'modulo_que_nao_existe') as ok", [A.id])).rows[0].ok).toBe(true);
    });
  });

  it("chamada interna SEM auth.uid() (servidor) respeita o enforcement: não é um atalho para liberar", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      await as("service");
      expect((await db.query("select auth.uid() is null as n")).rows[0].n).toBe(true);
      expect(await allowed(A)).toBe(false);
      // O mesmo vale para o dono do banco (gatilhos SECURITY DEFINER e pg_cron rodam assim).
      await as("postgres");
      expect(await allowed(A)).toBe(false);
    });
  });

  it("empresa B não é afetada pelo estado da A", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      await as("service");
      expect(await allowed(A)).toBe(false);
      expect(await allowed(B)).toBe(true);
    });
  });
});

describe("Registro do bloqueio hipotético em 'shadow' (module_gate)", () => {
  const shadowEvents = async (c: Company) => Number((await db.query("select count(*)::int as n from client_module_events where client_id = $1 and action = 'shadow_block'", [c.id])).rows[0].n);

  it("em 'shadow' libera, grava um evento por contexto e não repete dentro de 1 hora", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "shadow");
      await setModule(A, "disabled");
      await as("service");
      const gate = async (ctx: string) => (await db.query("select public.module_gate($1, 'agenda', $2) as ok", [A.id, ctx])).rows[0].ok;
      expect(await gate("trigger:teste")).toBe(true);
      expect(await gate("trigger:teste")).toBe(true);
      expect(await shadowEvents(A)).toBe(1);
      expect(await gate("pagina:agenda")).toBe(true);
      expect(await shadowEvents(A)).toBe(2);
      const e = (await db.query("select reason, summary from client_module_events where client_id = $1 and action = 'shadow_block' order by reason", [A.id])).rows;
      expect(e.map((x) => x.reason)).toEqual(["pagina:agenda", "trigger:teste"]);
      expect(e[0].summary).toEqual({ state: "shadow_blocked" });
    });
  });

  it("depois de 1 hora registra de novo", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "shadow");
      await setModule(A, "disabled");
      await db.query("insert into client_module_events (client_id, module_key, action, reason, created_at) values ($1, 'agenda', 'shadow_block', 'trigger:antigo', now() - interval '2 hours')", [A.id]);
      await as("service");
      await db.query("select public.module_gate($1, 'agenda', 'trigger:antigo')", [A.id]);
      expect(await shadowEvents(A)).toBe(2);
    });
  });

  it("em 'off' não registra; em 'on' bloqueia e também não registra; módulo habilitado em shadow não registra", async () => {
    for (const [mode, status, expected] of [["off", "disabled", true], ["on", "disabled", false], ["shadow", "enabled", true]] as const) {
      await tx(async (as) => {
        await setEnforcement(A, mode);
        await setModule(A, status);
        await as("service");
        expect((await db.query("select public.module_gate($1, 'agenda', 'x') as ok", [A.id])).rows[0].ok, `${mode}/${status}`).toBe(expected);
        expect(await shadowEvents(A), `${mode}/${status}`).toBe(0);
      });
    }
  });

  it("ninguém do app chama o registro: nem dono, nem equipe Naya, nem visitante", async () => {
    for (const who of [{ user: A.owner }, { user: staff }] as const) {
      await tx(async (as) => {
        await as(who);
        await rejects(db.query("select public.module_gate($1, 'agenda', 'x')", [A.id]));
      });
    }
    await tx(async () => {
      await db.query("set local role anon");
      await rejects(db.query("select public.module_gate($1, 'agenda', 'x')", [A.id]));
    });
  });
});

describe("Consulta pelo app: só a própria empresa, e a equipe Naya", () => {
  it("quem não é do app não executa a decisão interna (nem com sessão válida)", async () => {
    for (const fn of ["module_state", "module_allowed"]) {
      expect(await rejects(db.as({ user: A.owner }, `select public.${fn}($1, 'agenda')`, [A.id]))).toMatch(/permission denied for function/);
      expect(await rejects(db.as("anon", `select public.${fn}($1, 'agenda')`, [A.id]))).toMatch(/permission denied for function/);
    }
  });

  it("o servidor não chama as funções do app (sem auth.uid() elas devolveriam 'nenhum módulo desligado', um fail-open): recusa explícita", async () => {
    await tx(async (as) => {
      await as("service");
      await rejects(db.query("select public.can_use_module($1, 'agenda')", [A.id]));
    });
    await tx(async (as) => {
      await as("service");
      await rejects(db.query("select public.disabled_modules($1)", [A.id]));
    });
  });

  it("membros da empresa (dono e recepção) veem o mesmo resultado da decisão interna", async () => {
    for (const who of [A.owner, A.reception]) {
      await tx(async (as) => {
        await setEnforcement(A, "on");
        await as({ user: who });
        expect(await canUse(A)).toBe(true);
        expect(await disabledList(A)).toEqual([]);
      });
      await tx(async (as) => {
        await setEnforcement(A, "on");
        await setModule(A, "disabled");
        await as({ user: who });
        expect(await canUse(A)).toBe(false);
        expect(await disabledList(A)).toEqual(["agenda"]);
      });
    }
  });

  it("em 'off' e 'shadow' o membro continua podendo usar, mas a lista crua mostra o módulo desligado (o app decide pelo enforcement)", async () => {
    for (const mode of ["off", "shadow"]) {
      await tx(async (as) => {
        await setEnforcement(A, mode);
        await setModule(A, "disabled");
        await as({ user: A.owner });
        expect(await canUse(A)).toBe(true);
        expect(await disabledList(A)).toEqual(["agenda"]);
      });
    }
  });

  it("vencido aparece como desligado na lista, sem mudar o status", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "enabled", "now() - interval '1 day'");
      await as({ user: A.owner });
      expect(await disabledList(A)).toEqual(["agenda"]);
      expect(await canUse(A)).toBe(false);
    });
  });

  it("a equipe Naya consulta qualquer empresa e fica sujeita ao módulo", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      await as({ user: staff });
      expect(await canUse(A)).toBe(false);
      expect(await disabledList(A)).toEqual(["agenda"]);
      expect(await canUse(B)).toBe(true);
      expect(await disabledList(B)).toEqual([]);
    });
  });

  it("quem é de outra empresa não descobre o estado do módulo: a resposta é a mesma com o módulo ligado ou desligado", async () => {
    const probe = async (setup: () => Promise<unknown>) =>
      tx(async (as) => {
        await setup();
        await as({ user: B.owner });
        return { use: await canUse(A), list: await disabledList(A) };
      });
    const ligado = await probe(async () => setEnforcement(A, "on"));
    const desligado = await probe(async () => { await setEnforcement(A, "on"); await setModule(A, "disabled"); });
    const vencido = await probe(async () => { await setEnforcement(A, "on"); await setModule(A, "enabled", "now() - interval '1 day'"); });
    expect(ligado).toEqual({ use: false, list: [] });
    expect(desligado).toEqual(ligado);
    expect(vencido).toEqual(ligado);
    // E a empresa dele continua funcionando normalmente.
    await tx(async (as) => {
      await as({ user: B.owner });
      expect(await canUse(B)).toBe(true);
    });
  });

  it("empresa inexistente: sem erro e sem pista para quem consulta", async () => {
    await tx(async (as) => {
      await as({ user: A.owner });
      const ghost = randomUUID();
      expect((await db.query("select public.can_use_module($1, 'agenda') as ok", [ghost])).rows[0].ok).toBe(false);
      expect((await db.query("select public.disabled_modules($1) as l", [ghost])).rows[0].l).toEqual([]);
    });
  });

  it("visitante sem login não executa as funções do app", async () => {
    expect(await rejects(db.as("anon", "select public.can_use_module($1, 'agenda')", [A.id]))).toMatch(/permission denied for function/);
    expect(await rejects(db.as("anon", "select public.disabled_modules($1)", [A.id]))).toMatch(/permission denied for function/);
  });
});

describe("Leitura e escrita das tabelas", () => {
  const rows = async (who: { user: string } | "anon", sql: string, params: unknown[] = []) => (await db.as(who, sql, params)).rows;

  it("client_modules: o membro lê só as linhas da própria empresa (dono e recepção); a equipe Naya lê as duas", async () => {
    for (const u of [A.owner, A.reception]) {
      expect((await rows({ user: u }, "select client_id from client_modules where client_id = $1", [A.id])).length).toBe(1);
      expect(await rows({ user: u }, "select client_id from client_modules where client_id = $1", [B.id])).toEqual([]);
    }
    expect((await rows({ user: staff }, "select client_id from client_modules where client_id = any($1)", [[A.id, B.id]])).length).toBe(2);
  });

  it("client_modules: dono e recepção NÃO escrevem (nem a própria empresa); visitante nem lê", async () => {
    for (const u of [A.owner, A.reception]) {
      const up = await db.as({ user: u }, "update client_modules set status = 'disabled' where client_id = $1", [A.id]);
      expect(up.rowCount).toBe(0);
      const del = await db.as({ user: u }, "delete from client_modules where client_id = $1", [A.id]);
      expect(del.rowCount).toBe(0);
      await rejects(db.as({ user: u }, "insert into client_modules (client_id, module_key) values ($1, 'outro')", [A.id]));
    }
    // O dono também não troca o enforcement da própria empresa: o update em clients não acha linha para ele.
    expect((await db.as({ user: A.owner }, "update clients set module_enforcement = 'off' where id = $1", [A.id])).rowCount).toBe(0);
    expect(await rejects(db.as("anon", "select * from client_modules"))).toMatch(/permission denied for table/);
    expect(await rejects(db.as({ user: A.owner }, "truncate client_modules"))).toMatch(/permission denied for table/);
  });

  it("o dono da empresa não muda o próprio enforcement nem pelas funções de edição da empresa", async () => {
    await tx(async (as) => {
      await setEnforcement(A, "on");
      await as({ user: A.owner });
      await db.query("select public.update_client_details($1, '{\"name\":\"Nome novo\",\"module_enforcement\":\"off\"}'::jsonb)", [A.id]);
      await as("postgres");
      expect((await db.query("select module_enforcement as e from clients where id = $1", [A.id])).rows[0].e).toBe("on");
    });
  });

  it("client_modules: a equipe Naya liga e desliga (e só ela), e cada mudança vira evento com quem fez", async () => {
    await tx(async (as) => {
      await as({ user: staff });
      const up = await db.query("update client_modules set status = 'disabled' where client_id = $1 and module_key = 'agenda'", [A.id]);
      expect(up.rowCount).toBe(1);
      await db.query("update client_modules set valid_until = now() + interval '30 days' where client_id = $1 and module_key = 'agenda'", [A.id]);
      await db.query("update client_modules set status = 'enabled' where client_id = $1 and module_key = 'agenda'", [A.id]);
      await db.query("update client_modules set status = 'enabled' where client_id = $1 and module_key = 'agenda'", [A.id]); // sem mudança: sem evento
      // Eventos criados nesta transação (created_at = now()): a linha de exemplo das fixtures é de outra transação.
      const ev = (await db.query("select action, by_user, summary from client_module_events where client_id = $1 and module_key = 'agenda' and created_at = now() order by action", [A.id])).rows;
      const actions = ev.map((e) => e.action);
      expect(actions.filter((a) => a === "disabled")).toHaveLength(1);
      expect(actions.filter((a) => a === "validity_changed")).toHaveLength(1);
      expect(actions.filter((a) => a === "enabled")).toHaveLength(1);
      expect(ev.every((e) => e.by_user === staff)).toBe(true);
      expect(Object.keys(ev.find((e) => e.action === "validity_changed")!.summary as object).sort()).toEqual(["from", "to"]);
      const m = (await db.query("select updated_by from client_modules where client_id = $1 and module_key = 'agenda'", [A.id])).rows[0];
      expect(m.updated_by).toBe(staff);
    });
  });

  it("client_module_events: leitura pela equipe Naya e por quem tem Configurações (dono) só na própria empresa; recepção, visitante e outra empresa não leem", async () => {
    expect((await rows({ user: A.owner }, "select id from client_module_events where client_id = $1", [A.id])).length).toBeGreaterThan(0);
    expect(await rows({ user: A.owner }, "select id from client_module_events where client_id = $1", [B.id])).toEqual([]);
    expect(await rows({ user: A.reception }, "select id from client_module_events where client_id = $1", [A.id])).toEqual([]);
    expect((await rows({ user: staff }, "select id from client_module_events where client_id = any($1)", [[A.id, B.id]])).length).toBeGreaterThanOrEqual(2);
    expect(await rejects(db.as("anon", "select * from client_module_events"))).toMatch(/permission denied for table/);
  });

  it("client_module_events: ninguém do app escreve, nem o dono, nem a equipe Naya (nem insert, nem update, nem delete, nem truncate)", async () => {
    for (const u of [A.owner, staff]) {
      expect(await rejects(db.as({ user: u }, "insert into client_module_events (client_id, module_key, action) values ($1, 'agenda', 'enabled')", [A.id]))).toMatch(/permission denied for table/);
      expect(await rejects(db.as({ user: u }, "update client_module_events set reason = 'x' where client_id = $1", [A.id]))).toMatch(/permission denied for table/);
      expect(await rejects(db.as({ user: u }, "delete from client_module_events where client_id = $1", [A.id]))).toMatch(/permission denied for table/);
      expect(await rejects(db.as({ user: u }, "truncate client_module_events"))).toMatch(/permission denied for table/);
    }
  });

  it("restrições: valores inválidos de enforcement, status, origem, chave e ação são recusados", async () => {
    await rejects(db.query("update clients set module_enforcement = 'talvez' where id = $1", [A.id]));
    await rejects(db.query("insert into client_modules (client_id, module_key, status) values ($1, 'x1', 'quebrado')", [A.id]));
    await rejects(db.query("insert into client_modules (client_id, module_key, source) values ($1, 'x2', 'brinde')", [A.id]));
    await rejects(db.query("insert into client_modules (client_id, module_key) values ($1, 'Agenda Nova')", [A.id]));
    await rejects(db.query("insert into client_module_events (client_id, module_key, action) values ($1, 'agenda', 'apagou')", [A.id]));
    for (const source of ["plan", "addon", "override"]) {
      await tx(async () => {
        await db.query("insert into client_modules (client_id, module_key, source) values ($1, 'teste_origem', $2)", [A.id, source]);
      });
    }
  });

  it("apagar a empresa leva junto os módulos e o histórico, sem erro do gatilho de auditoria", async () => {
    await tx(async () => {
      const id = String((await db.query("insert into clients (slug, name, segment) values ($1, 'Efêmera', 'estetica') returning id", [`efemera-${randomUUID().slice(0, 8)}`])).rows[0].id);
      await db.query("update client_modules set status = 'disabled' where client_id = $1", [id]);
      expect(Number((await db.query("select count(*)::int as n from client_module_events where client_id = $1", [id])).rows[0].n)).toBe(1);
      await db.query("delete from clients where id = $1", [id]);
      expect(Number((await db.query("select count(*)::int as n from client_modules where client_id = $1", [id])).rows[0].n)).toBe(0);
      expect(Number((await db.query("select count(*)::int as n from client_module_events where client_id = $1", [id])).rows[0].n)).toBe(0);
    });
  });
});

describe("Migração sobre empresas que já existiam", () => {
  it("recebem a Agenda habilitada, enforcement 'off' e nenhum evento", async () => {
    const old = await openPgliteBefore(MIGRATION);
    try {
      const c1 = await company(old, "Velha1");
      const c2 = await company(old, "Velha2");
      expect((await old.query("select to_regclass('public.client_modules') as t")).rows[0].t).toBeNull();
      await old.exec!(readFileSync(join(process.cwd(), "supabase", "migrations", MIGRATION), "utf8"));
      for (const c of [c1, c2]) {
        const r = (await old.query("select c.module_enforcement as e, m.module_key, m.status, m.valid_until from clients c join client_modules m on m.client_id = c.id where c.id = $1", [c.id])).rows;
        expect(r).toEqual([{ e: "off", module_key: "agenda", status: "enabled", valid_until: null }]);
        expect(Number((await old.query("select count(*)::int as n from client_module_events where client_id = $1", [c.id])).rows[0].n)).toBe(0);
        expect((await old.query("select public.module_allowed($1, 'agenda') as ok", [c.id])).rows[0].ok).toBe(true);
      }
    } finally {
      await old.close();
    }
  }, 120000);
});
