// Módulo Agenda desligado (enforcement = on): nenhuma tarefa que dependa da Agenda entra na fila de automation_runs; ela entra como
// 'cancelado' com o motivo, e o resto continua. Em 'shadow' nada é cancelado e o bloqueio hipotético é registrado. Banco de verdade.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "FA");
  B = await company(db, "FB");
}, 60000);
afterAll(async () => db?.close());

async function tx<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try { return await fn(); } finally { await db.query("rollback"); }
}
const setEnforcement = (c: Company, mode: string) => db.query("update clients set module_enforcement = $2 where id = $1", [c.id, mode]);
const setModule = (c: Company, status: string, validUntil: string | null = null) =>
  db.query("update client_modules set status = $3, valid_until = " + (validUntil ?? "null") + " where client_id = $1 and module_key = $2", [c.id, "agenda", status]);
const auto = async (c: Company, kind: string) => String((await db.query("select id from automations where client_id = $1 and kind = $2 and managed limit 1", [c.id, kind])).rows[0].id);
const DAY = 86400000;
const future = (days: number) => new Date(Date.now() + days * DAY).toISOString();
let step = 1000;
// Insere a tarefa direto na fila (como qualquer produtor) e devolve como ela ficou.
const enqueue = async (c: Company, automation: string, opts: { appointment?: boolean; conversation?: boolean } = {}) =>
  (await db.query(
    "insert into automation_runs (client_id, automation_id, contact_id, appointment_id, conversation_id, step, due_at) values ($1, $2, $3, $4, $5, $6, now() + interval '1 day') returning status, reason",
    [c.id, automation, c.ids.contact, opts.appointment ? c.ids.appointment : null, opts.conversation ? c.ids.conversation : null, ++step],
  )).rows[0] as { status: string; reason: string | null };
const shadowEvents = async (c: Company) => Number((await db.query("select count(*)::int as n from client_module_events where client_id = $1 and action = 'shadow_block' and reason = 'trigger:automation_runs'", [c.id])).rows[0].n);

const AGENDA_KINDS = ["lembrete", "confirmacao", "falta_deteccao"];

describe("fila de tarefas com a Agenda desligada (enforcement on)", () => {
  it("tarefas da Agenda (lembrete, confirmação, detecção de falta) entram canceladas com o motivo", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      for (const kind of AGENDA_KINDS) {
        expect(await enqueue(A, await auto(A, kind), { appointment: true }), kind).toEqual({ status: "cancelado", reason: "modulo_desligado" });
      }
    });
  });

  it("follow-up \"sem agendamento\" (sem agendamento vinculado) também entra cancelado", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      expect(await enqueue(A, await auto(A, "lead_sem_agendamento"), { conversation: true })).toEqual({ status: "cancelado", reason: "modulo_desligado" });
    });
  });

  it("o que não depende da Agenda continua entrando normalmente (encerramento e NPS de conversa)", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      expect((await enqueue(A, await auto(A, "encerramento"), { conversation: true })).status).toBe("agendado");
      expect((await enqueue(A, await auto(A, "nps"), { conversation: true })).status).toBe("agendado");
    });
  });

  it("NPS ligado a um agendamento depende da Agenda; sem agendamento, não", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      expect((await enqueue(A, await auto(A, "nps"), { appointment: true })).status).toBe("cancelado");
    });
  });

  it("máquina personalizada: gatilho de agendamento cancela; gatilho de conversa encerrada não", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      const custom = async (event: string) => String((await db.query(
        "insert into automations (client_id, kind, name, trigger_event, layer, channels, steps) values ($1, 'personalizada', $2, $3, 'depois', '{whatsapp}', $4) returning id",
        [A.id, `M ${event}`, event, JSON.stringify([{ delay_minutes: 0, text: "Oi!" }])],
      )).rows[0].id);
      for (const ev of ["agendamento_criado", "compareceu", "faltou", "cancelou"]) {
        expect((await enqueue(A, await custom(ev), { conversation: true })).status, ev).toBe("cancelado");
      }
      expect((await enqueue(A, await custom("conversa_encerrada"), { conversation: true })).status).toBe("agendado");
    });
  });

  it("módulo vencido (valid_until no passado) também cancela, sem mudar o status gravado", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      await setModule(A, "enabled", "now() - interval '1 day'");
      expect((await enqueue(A, await auto(A, "lembrete"), { appointment: true })).status).toBe("cancelado");
      expect((await db.query("select status from client_modules where client_id = $1 and module_key = 'agenda'", [A.id])).rows[0].status).toBe("enabled");
    });
  });

  it("com o módulo habilitado em 'on', tudo entra normalmente", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      for (const kind of AGENDA_KINDS) expect((await enqueue(A, await auto(A, kind), { appointment: true })).status, kind).toBe("agendado");
    });
  });

  it("a empresa B não é afetada pelo estado da A", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      expect((await enqueue(B, await auto(B, "lembrete"), { appointment: true })).status).toBe("agendado");
    });
  });
});

describe("caminho real: os gatilhos de appointments passam pela mesma barreira", () => {
  const createAppt = async (c: Company) => String((await db.query(
    "insert into appointments (client_id, contact_id, starts_at, ends_at, status) values ($1, $2, $3, $4, 'marcado') returning id",
    [c.id, c.ids.contact, future(30), future(30 + 1 / 24)],
  )).rows[0].id);
  const runs = async (appointment: string) => (await db.query("select status, reason from automation_runs where appointment_id = $1", [appointment])).rows as { status: string; reason: string | null }[];

  it("'off': agendar cria lembrete e confirmação como sempre", async () => {
    await tx(async () => {
      const rows = await runs(await createAppt(A));
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(rows.every((r) => r.status === "agendado")).toBe(true);
    });
  });

  it("'on' com a Agenda desligada: todas as tarefas geradas pelo agendamento nascem canceladas com o motivo", async () => {
    await tx(async () => {
      await setEnforcement(A, "on");
      await setModule(A, "disabled");
      const rows = await runs(await createAppt(A));
      expect(rows.length).toBeGreaterThanOrEqual(2);
      expect(rows.every((r) => r.status === "cancelado" && r.reason === "modulo_desligado")).toBe(true);
    });
  });
});

describe("'shadow': não cancela e registra o bloqueio hipotético", () => {
  it("a tarefa entra normal e fica um evento por hora e contexto", async () => {
    await tx(async () => {
      await setEnforcement(A, "shadow");
      await setModule(A, "disabled");
      expect((await enqueue(A, await auto(A, "lembrete"), { appointment: true })).status).toBe("agendado");
      expect((await enqueue(A, await auto(A, "confirmacao"), { appointment: true })).status).toBe("agendado");
      expect(await shadowEvents(A)).toBe(1);
    });
  });
  it("tarefa que não depende da Agenda não gera registro", async () => {
    await tx(async () => {
      await setEnforcement(A, "shadow");
      await setModule(A, "disabled");
      expect((await enqueue(A, await auto(A, "encerramento"), { conversation: true })).status).toBe("agendado");
      expect(await shadowEvents(A)).toBe(0);
    });
  });
});

describe("privilégios da função de guarda", () => {
  it("só o servidor a executa; nem o dono da empresa nem visitante", async () => {
    const can = async (role: string) => (await db.query("select has_function_privilege($1, 'public.automation_runs_module_guard()', 'execute') as ok", [role])).rows[0].ok;
    expect(await can("anon")).toBe(false);
    expect(await can("authenticated")).toBe(false);
    expect(await can("service_role")).toBe(true);
  });
});
