// Prova que uma empresa não lê, não altera e não aponta para dados de outra, em TODAS as tabelas.
// Tabela nova sem regra de acesso, sem linha de exemplo ou sem a trava de ligação faz este teste falhar.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonRows, openDb, rejects, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let staff: string;
let tables: string[];

// Só o servidor lê. Nem o dono enxerga. (inbound_failures: fila da F10, RLS ligada e nenhuma política; só service_role.)
const SERVER_ONLY = ["secrets", "inbound_failures", "reply_send_slots"];
// Leitura restrita a quem tem a permissão de configurações ou de equipe.
const RESTRICTED = ["gateway_instances", "contact_deletion_log", "ai_usage", "translation_usage", "speech_usage", "ai_settings", "invites", "notification_targets", "crm_tasks", "referral_programs", "referrers", "referrals", "referral_rewards", "content_arts", "content_copies", "campaigns", "client_module_events", "bulk_send_slots"];

const count = async (who: { user: string } | "anon", table: string, client: string) => {
  const col = table === "clients" ? "id" : "client_id";
  try {
    return Number((await db.as(who, `select count(*)::int as n from public.${table} where ${col} = $1`, [client])).rows[0].n);
  } catch (e) {
    // Recusa total (sem permissão na tabela) também é proteção: conta como nada lido.
    if (/permission denied/.test((e as Error).message)) return 0;
    throw e;
  }
};

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "A");
  B = await company(db, "B");
  staff = await staffUser(db);
  tables = (
    await db.query(`
      select c.relname as name from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
        and (c.relname = 'clients' or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'client_id' and not a.attisdropped))
      order by 1`)
  ).rows.map((r) => String(r.name));
}, 60000);

afterAll(async () => db?.close());

describe(`Isolamento entre empresas`, () => {
  it("encontra as tabelas da empresa", () => {
    expect(tables.length).toBeGreaterThanOrEqual(30);
  });

  it("toda tabela tem regra de acesso ligada", async () => {
    const off = (await db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)).rows;
    expect(off).toEqual([]);
  });

  it("toda tabela tem dados de exemplo nas duas empresas (senão o teste não prova nada)", async () => {
    for (const t of tables) {
      const col = t === "clients" ? "id" : "client_id";
      for (const c of [A, B]) {
        const n = Number((await db.query(`select count(*)::int as n from public.${t} where ${col} = $1`, [c.id])).rows[0].n);
        expect(n, `${t} sem linha de exemplo`).toBeGreaterThan(0);
      }
    }
  });

  it("o dono da empresa A não lê nada da empresa B", async () => {
    for (const t of tables) expect(await count({ user: A.owner }, t, B.id), t).toBe(0);
  });

  it("o dono da empresa A lê os próprios dados (menos os segredos)", async () => {
    for (const t of tables) {
      const n = await count({ user: A.owner }, t, A.id);
      if (SERVER_ONLY.includes(t)) expect(n, t).toBe(0);
      else expect(n, t).toBeGreaterThan(0);
    }
  });

  it("a recepção da empresa A não lê dados restritos nem os da empresa B", async () => {
    for (const t of tables) {
      expect(await count({ user: A.reception }, t, B.id), t).toBe(0);
      if ([...SERVER_ONLY, ...RESTRICTED].includes(t)) expect(await count({ user: A.reception }, t, A.id), t).toBe(0);
    }
  });

  it("visitante sem login não lê nada", async () => {
    for (const t of tables) for (const c of [A, B]) expect(await count("anon", t, c.id), t).toBe(0);
  });

  it("a equipe Naya enxerga as duas empresas", async () => {
    for (const c of [A, B]) {
      expect(await count({ user: staff }, "clients", c.id)).toBe(1);
      expect(await count({ user: staff }, "conversations", c.id)).toBeGreaterThan(0);
    }
  });

  it("o dono da empresa A não altera nem apaga dados da empresa B", async () => {
    for (const t of tables) {
      const col = t === "clients" ? "id" : "client_id";
      const up = await db.as({ user: A.owner }, `update public.${t} set ${col} = ${col} where ${col} = $1`, [B.id]).catch(() => ({ rowCount: 0 }));
      const del = await db.as({ user: A.owner }, `delete from public.${t} where ${col} = $1`, [B.id]).catch(() => ({ rowCount: 0 }));
      expect(up.rowCount, `update ${t}`).toBe(0);
      expect(del.rowCount, `delete ${t}`).toBe(0);
    }
    expect(await count({ user: staff }, "contacts", B.id)).toBeGreaterThan(0);
  });

  it("o dono da empresa A não cria dados dentro da empresa B", async () => {
    await rejects(db.as({ user: A.owner }, "insert into contacts (client_id, name) values ($1, 'Intruso')", [B.id]));
    await rejects(db.as({ user: A.owner }, "insert into brain_items (client_id, layer, answer) values ($1, 'faq', 'x')", [B.id]));
    await rejects(db.as({ user: A.owner }, "insert into members (client_id, user_id) values ($1, $2)", [B.id, A.owner]));
    await rejects(db.as({ user: A.owner }, "update contacts set client_id = $1 where client_id = $2", [B.id, A.id]));
  });

  it("nenhum dado da empresa A pode apontar para um dado da empresa B", async () => {
    // Nem mesmo o servidor consegue gravar essa mistura.
    await rejects(db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, now(), now() + interval '1h')", [A.id, B.ids.contact]));
    await rejects(db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body) values ($1, $2, $3, 'out', 'ia', 'x')", [A.id, B.ids.conversation, A.ids.channel]));
    await rejects(db.query("update members set role_id = (select id from roles where client_id = $1 and is_owner) where user_id = $2", [B.id, A.reception]));
    // F10: a fila de mensagens não gravadas também não aceita canal de outra empresa (migração 20261212000002).
    await rejects(db.query("insert into inbound_failures (client_id, channel_id, external_id, payload) values ($1, $2, 'mistura', '{}')", [A.id, B.ids.channel]));
  });

  it("inbound_failures (F10): só o servidor grava na fila; ninguém de dentro nem de fora insere, nem na própria empresa nem na de outra", async () => {
    const insert = "insert into inbound_failures (client_id, channel_id, external_id, payload) values ($1, $2, $3, '{}')";
    const quem: [string, { user: string } | "anon"][] = [
      ["dono A", { user: A.owner }],
      ["recepção A", { user: A.reception }],
      ["equipe Naya", { user: staff }],
      ["visitante", "anon"],
    ];
    for (const [nome, who] of quem) {
      await rejects(db.as(who, insert, [A.id, A.ids.channel, `insercao-propria-${nome}`]));
      await rejects(db.as(who, insert, [B.id, B.ids.channel, `insercao-outra-${nome}`]));
    }
    // O mesmo comando feito pelo servidor funciona: a recusa acima vem da regra de acesso, não de um erro qualquer.
    const ok = await db.query(`${insert} returning id`, [A.id, A.ids.channel, "insercao-servidor"]);
    expect(ok.rows).toHaveLength(1);
    await db.query("delete from inbound_failures where client_id = $1 and external_id = 'insercao-servidor'", [A.id]);
  });

  it("toda ligação entre tabelas da empresa confere a empresa", async () => {
    const missing = (
      await db.query(`
        select c.conname from pg_constraint c
        where c.contype = 'f' and c.connamespace = 'public'::regnamespace and array_length(c.conkey, 1) = 1
          and (select attname from pg_attribute where attrelid = c.conrelid and attnum = c.conkey[1]) <> 'client_id'
          and exists (select 1 from pg_attribute where attrelid = c.conrelid and attname = 'client_id')
          and exists (select 1 from pg_attribute where attrelid = c.confrelid and attname = 'client_id')
          and not exists (select 1 from pg_constraint t where t.conrelid = c.conrelid and t.conname = c.conname || '_tenant')`)
    ).rows;
    expect(missing).toEqual([]);
  });

  it("conector MCP: cada um vê e revoga só os próprios endereços; o dono vê os da equipe", async () => {
    const seen = async (u: string) => (await db.as({ user: u }, "select id from mcp_tokens where client_id = $1", [A.id])).rows.map((r) => r.id);
    expect(await seen(A.reception)).toEqual([A.ids.mcpReception]);
    expect((await seen(A.owner)).sort()).toEqual([A.ids.mcpOwner, A.ids.mcpReception].sort());
    const up = await db.as({ user: A.reception }, "update mcp_tokens set revoked_at = now() where id = $1", [A.ids.mcpOwner]);
    expect(up.rowCount).toBe(0);
    await rejects(db.as({ user: A.owner }, "insert into mcp_tokens (client_id, user_id, name, token_hash) values ($1, $2, 'x', 'y')", [A.id, A.owner]));
    expect((await db.as({ user: A.owner }, "select id from mcp_tokens where client_id = $1", [B.id])).rows).toEqual([]);
  });

  it("opções próprias do menu: a recepção vê, mas só quem cuida das configurações cria", async () => {
    expect(await count({ user: A.reception }, "menu_items", A.id)).toBeGreaterThan(0);
    await rejects(db.as({ user: A.reception }, "insert into menu_items (client_id, label, answer) values ($1, 'x', 'y')", [A.id]));
    const ok = await db.as({ user: A.owner }, "insert into menu_items (client_id, label, answer) values ($1, 'Planos', 'Mensal e anual')", [A.id]);
    expect(ok.rowCount).toBe(1);
  });

  it("permissões por módulo: a recepção lê o Cérebro mas não altera", async () => {
    expect(await count({ user: A.reception }, "brain_items", A.id)).toBeGreaterThan(0);
    await rejects(db.as({ user: A.reception }, "insert into brain_items (client_id, layer, answer) values ($1, 'faq', 'x')", [A.id]));
    const up = await db.as({ user: A.reception }, "update brain_items set answer = 'mudou' where client_id = $1", [A.id]);
    expect(up.rowCount).toBe(0);
    const ok = await db.as({ user: A.reception }, "insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, '2026-11-01 10:00-03', '2026-11-01 11:00-03')", [A.id, A.ids.contact]);
    expect(ok.rowCount).toBe(1);
  });
});

describe("Configurações da empresa", () => {
  it("o dono muda nome e cidade da própria empresa, mas não da outra", async () => {
    await db.as({ user: A.owner }, "select public.update_client_profile($1, 'Novo nome', 'estetica', 'Campinas, SP', 'America/Sao_Paulo')", [A.id]);
    await rejects(db.as({ user: A.owner }, "select public.update_client_profile($1, 'Invadido', null, null, null)", [B.id]));
    await rejects(db.as({ user: A.reception }, "select public.set_ai_budget($1, 99999)", [A.id]));
    await rejects(db.as({ user: A.owner }, "update clients set plan = 'completo' where id = $1 returning id", [A.id]).then((r) => { if (!r.rowCount) throw new Error("recusado"); }));
  });
});

describe("Radar (visão do CRM)", () => {
  it("a visão do CRM só mostra clientes da própria empresa", async () => {
    const mine = (await db.as({ user: A.owner }, "select count(*)::int as n from contact_crm where client_id = $1", [A.id])).rows[0].n;
    const other = (await db.as({ user: A.owner }, "select count(*)::int as n from contact_crm where client_id = $1", [B.id])).rows[0].n;
    const anon = (await anonRows(db.as("anon", "select count(*)::int as n from contact_crm", [])))[0]?.n ?? 0; // vazio ou recusado pelo banco
    expect([Number(mine) > 0, other, anon]).toEqual([true, 0, 0]);
  });

  it("calcula compras, etapa do funil e NPS do cliente", async () => {
    const r = (await db.as({ user: A.owner }, "select purchases, revenue, pipeline_stage, nps_category, channel, opt_out from contact_crm where id = $1", [A.ids.contact])).rows[0];
    expect({ ...r, purchases: Number(r.purchases) }).toMatchObject({ purchases: 1, pipeline_stage: "agendado", nps_category: "promotor", channel: "simulado", opt_out: false });
    expect(Number(r.revenue)).toBe(180);
  });

  it("a recepção (sem Radar) não vê a fila de mensagens", async () => {
    expect((await db.as({ user: A.reception }, "select count(*)::int as n from crm_tasks where client_id = $1", [A.id])).rows[0].n).toBe(0);
  });

  it("mover o card na mão vale mais que a etapa calculada sozinha; só quem tem a permissão de clientes move", async () => {
    // db.as desfaz tudo no fim da chamada; para ver o efeito de uma escrita, esta usa db.query (sem regras de
    // acesso, como as fixtures) para a escrita e a leitura, e db.as só para conferir que a Recepção é barrada.
    const C = await company(db, "M");
    const before = (await db.query("select pipeline_stage from contact_crm where id = $1", [C.ids.contact])).rows[0].pipeline_stage;
    expect(before).toBe("agendado"); // calculada sozinha
    expect((await db.as({ user: C.reception }, "update contacts set pipeline_stage = 'perdido' where id = $1", [C.ids.contact])).rowCount).toBe(0);
    await db.query("update contacts set pipeline_stage = 'perdido' where id = $1", [C.ids.contact]);
    expect((await db.query("select pipeline_stage from contact_crm where id = $1", [C.ids.contact])).rows[0].pipeline_stage).toBe("perdido");
    await db.query("update contacts set pipeline_stage = null where id = $1", [C.ids.contact]); // "Automática" de volta
    expect((await db.query("select pipeline_stage from contact_crm where id = $1", [C.ids.contact])).rows[0].pipeline_stage).toBe("agendado");
  });
});
