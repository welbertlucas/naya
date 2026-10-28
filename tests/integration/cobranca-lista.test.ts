// Disparo para inadimplentes, parte 2a (migração 20261214000019): texto da cobrança, lista e itens. Leitura por quem tem campanhas e pela equipe Naya, isolamento entre empresas,
// escrita SÓ pelo servidor, a função que coloca o aviso na lista (falhou, repetido, pago, tirado pelo dono), integridade, mesma empresa, exclusão de contato e rollback.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let EP_A = "";
let CONTATO_A = "";
const U: Record<string, string> = {};
const TABELAS = ["integration_message_texts", "dispatch_lists", "dispatch_items"];
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000019_cobranca_lista.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000019_cobranca_lista.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const DESCIDA_EVO_RADAR = readFileSync(join(process.cwd(), "supabase", "rollbacks", "20261214000024_evo_condicoes_radar.down.sql"), "utf8"); // as portarias do Radar dependem destas tabelas: descem antes

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `CB ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const n = async (quem: string, tabela: string, empresa = A.id) => Number((await db.as({ user: U[quem] }, `select count(*)::int as n from ${tabela} where client_id = $1`, [empresa])).rows[0].n);
const erro = async (p: Promise<unknown>) => { try { await p; return ""; } catch (e) { return (e as Error).message; } };
// Tudo como o servidor, numa transação desfeita no fim.
async function comoServidor<T>(fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try { await db.query("set local role service_role"); return await fn(); } finally { await db.query("rollback"); }
}
let seq = 0;
const aviso = async (tipo: string, over: { contato?: string | null; teste?: boolean; nome?: string; valor?: string } = {}) => (await db.query(
  "insert into integration_events (client_id, endpoint_id, external_id, event_type, is_test, contact_id, payload) values ($1, $2, $3, $4, $5, $6, $7) returning id",
  [A.id, EP_A, `t-${++seq}`, tipo, over.teste ?? false, over.contato === undefined ? CONTATO_A : over.contato, JSON.stringify({ contato: { nome: over.nome ?? "Carla" }, dados: { valor: over.valor ?? "129,90", link: "https://pag.empresa.com.br/a" } })],
)).rows[0].id as string;
const aplica = async (ev: string) => (await db.query("select public.cobranca_aplicar_aviso($1) as r", [ev])).rows[0].r as string;
const item = async (contato = CONTATO_A) => (await db.query("select i.status, i.reason, i.events_count, i.vars, i.event_id from dispatch_items i join dispatch_lists l on l.id = i.list_id where l.client_id = $1 and l.status = 'aberta' and i.contact_id = $2", [A.id, contato])).rows[0];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "CA");
  B = await company(db, "CB");
  EP_A = (await db.query("select id from integration_endpoints where client_id = $1 limit 1", [A.id])).rows[0].id as string;
  CONTATO_A = (await db.query("insert into contacts (client_id, name, phone) values ($1, 'Carla Cobrança', '5527999990001') returning id", [A.id])).rows[0].id as string;
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["marketing com campanhas"] = await entrar("Marketing", ["campanhas"]);
  U["gerente só com configuracoes"] = await entrar("Gerente", ["configuracoes"]);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("leitura", () => {
  it("lê o dono, quem tem campanhas e a equipe Naya; recepção e quem só tem configuracoes não leem", async () => {
    for (const t of TABELAS) {
      for (const q of ["dono", "marketing com campanhas", "equipe Naya"]) expect(await n(q, t), `${q}: ${t}`).toBe(1);
      for (const q of ["recepção", "gerente só com configuracoes"]) expect(await n(q, t), `${q}: ${t}`).toBe(0);
    }
  });
  it("isolamento entre empresas e anon sem acesso", async () => {
    for (const t of TABELAS) {
      expect(await n("dono de outra empresa", t, A.id), t).toBe(0);
      expect(await n("dono", t, B.id), t).toBe(0);
      expect(await erro(db.as("anon", `select count(*) from ${t}`)), t).toMatch(/permission denied/);
    }
  });
  it("só existe a policy de leitura e a RLS está ligada nas três", async () => {
    for (const t of TABELAS) {
      expect((await db.query("select policyname, cmd from pg_policies where tablename = $1", [t])).rows, t).toEqual([{ policyname: "ver", cmd: "SELECT" }]);
      expect((await db.query("select relrowsecurity from pg_class where relname = $1", [t])).rows[0].relrowsecurity, t).toBe(true);
    }
  });
});

describe("escrita só pelo servidor", () => {
  it("nenhum usuário grava, muda ou apaga pela API, nem o dono, nem a equipe Naya", async () => {
    const lista = (await db.query("select id from dispatch_lists where client_id = $1", [A.id])).rows[0].id;
    for (const q of ["dono", "marketing com campanhas", "equipe Naya", "recepção"]) {
      expect(await erro(db.as({ user: U[q] }, "insert into integration_message_texts (client_id, event_type, body) values ($1, 'cobranca.falhou', 'Texto falso de cobrança aqui')", [A.id])), `${q}: texto`).toMatch(/row-level security|permission denied|duplicate/);
      expect(await erro(db.as({ user: U[q] }, "insert into dispatch_lists (client_id, kind, status) values ($1, 'cobranca', 'aprovada')", [A.id])), `${q}: lista`).toMatch(/row-level security|permission denied/);
      expect(await erro(db.as({ user: U[q] }, "insert into dispatch_items (client_id, list_id, contact_id) values ($1, $2, $3)", [A.id, lista, CONTATO_A])), `${q}: item`).toMatch(/row-level security|permission denied/);
      for (const t of TABELAS) {
        expect((await db.as({ user: U[q] }, `update ${t} set client_id = client_id where client_id = $1`, [A.id])).rowCount, `${q}: update ${t}`).toBe(0);
        expect((await db.as({ user: U[q] }, `delete from ${t} where client_id = $1`, [A.id])).rowCount, `${q}: delete ${t}`).toBe(0);
      }
    }
  });
  it("a função da lista não pode ser chamada por usuário logado nem por anon; o servidor pode", async () => {
    const ev = (await db.query("select id from integration_events where client_id = $1 and external_id = 'aviso-exemplo'", [A.id])).rows[0].id as string;
    for (const q of ["dono", "equipe Naya"]) expect(await erro(db.as({ user: U[q] }, "select public.cobranca_aplicar_aviso($1)", [ev])), q).toMatch(/permission denied/);
    expect(await erro(db.as("anon", "select public.cobranca_aplicar_aviso($1)", [ev]))).toMatch(/permission denied/);
    await comoServidor(async () => expect(await aplica(ev)).toBe("ignorado"));
    const def = (await db.query("select prosecdef from pg_proc where proname = 'cobranca_aplicar_aviso'")).rows[0].prosecdef;
    expect(def).toBe(false); // SECURITY INVOKER: só faz o que quem chama já pode fazer
  });
});

describe("a função coloca o aviso na lista", () => {
  it("cobrança que falhou: cria a lista em aberto (se não há) e inclui o contato com as variáveis do aviso e o nome", async () => {
    await comoServidor(async () => {
      await db.query("delete from dispatch_lists where client_id = $1", [A.id]);
      expect(await aplica(await aviso("cobranca.falhou"))).toBe("incluido");
      expect(Number((await db.query("select count(*)::int as n from dispatch_lists where client_id = $1 and status = 'aberta'", [A.id])).rows[0].n)).toBe(1);
      expect(await item()).toMatchObject({ status: "incluido", events_count: 1, vars: { valor: "129,90", link: "https://pag.empresa.com.br/a", nome: "Carla" } });
    });
  });
  it("o mesmo contato de novo: um item só, com o aviso mais recente e a contagem", async () => {
    await comoServidor(async () => {
      await aplica(await aviso("cobranca.falhou"));
      const ev2 = await aviso("cobranca.falhou", { valor: "200,00" });
      await aplica(ev2);
      expect(await item()).toMatchObject({ status: "incluido", events_count: 2, event_id: ev2, vars: { valor: "200,00" } });
    });
  });
  it("cobrança paga cancela o contato com o motivo; uma falha nova depois devolve à lista", async () => {
    await comoServidor(async () => {
      await aplica(await aviso("cobranca.falhou"));
      expect(await aplica(await aviso("cobranca.paga"))).toBe("cancelado");
      expect(await item()).toMatchObject({ status: "cancelado", reason: "pago, segundo o sistema do negócio" });
      await aplica(await aviso("cobranca.falhou"));
      expect(await item()).toMatchObject({ status: "incluido", reason: null });
    });
  });
  it("cobrança paga de quem não está na lista não cria item", async () => {
    await comoServidor(async () => {
      const outro = (await db.query("insert into contacts (client_id, name, phone) values ($1, 'Sem cobrança', '5527999990002') returning id", [A.id])).rows[0].id as string;
      expect(await aplica(await aviso("cobranca.paga", { contato: outro }))).toBe("sem_item");
      expect(await item(outro)).toBeUndefined();
    });
  });
  it("quem o dono tirou continua fora quando chega aviso novo (a contagem sobe)", async () => {
    await comoServidor(async () => {
      await aplica(await aviso("cobranca.falhou"));
      await db.query("update dispatch_items set status = 'removido_pelo_dono', reason = 'você tirou da lista' where contact_id = $1", [CONTATO_A]);
      await aplica(await aviso("cobranca.falhou"));
      expect(await item()).toMatchObject({ status: "removido_pelo_dono", reason: "você tirou da lista" });
    });
  });
  it("ignora aviso de teste, sem contato e de outro tipo", async () => {
    await comoServidor(async () => {
      await db.query("delete from dispatch_lists where client_id = $1", [A.id]);
      expect(await aplica(await aviso("cobranca.falhou", { teste: true }))).toBe("ignorado");
      expect(await aplica(await aviso("cobranca.falhou", { contato: null }))).toBe("ignorado");
      expect(await aplica(await aviso("checkout.abandonado"))).toBe("ignorado");
      expect(await aplica(randomUUID())).toBe("ignorado");
      expect(Number((await db.query("select count(*)::int as n from dispatch_lists where client_id = $1", [A.id])).rows[0].n)).toBe(0);
    });
  });
});

describe("integridade", () => {
  const tenta = async (sql: string, params: unknown[] = []) => {
    await db.query("begin");
    try { await db.query("set local role service_role"); await db.query(sql, params); return ""; } catch (e) { return (e as Error).message; } finally { await db.query("rollback"); }
  };
  it("texto de 20 a 1000 caracteres e só para cobranca.falhou; aviso aceita cobranca.paga", async () => {
    const t = "insert into integration_message_texts (client_id, event_type, body) values ($1, $2, $3)";
    expect(await tenta(t, [B.id, "cobranca.falhou", "curto"])).toMatch(/check/i);
    expect(await tenta(t, [B.id, "cobranca.falhou", "x".repeat(1001)])).toMatch(/check/i);
    expect(await tenta(t, [B.id, "checkout.abandonado", "Texto com mais de vinte caracteres"])).toMatch(/check/i);
    expect(await tenta("insert into integration_events (client_id, endpoint_id, external_id, event_type, payload) values ($1, $2, 'p', 'cobranca.paga', '{}')", [A.id, EP_A])).toBe("");
  });
  it("uma lista em aberto por empresa e tipo; situação e tipo conhecidos", async () => {
    expect(await tenta("insert into dispatch_lists (client_id, kind) values ($1, 'cobranca')", [A.id])).toMatch(/dispatch_lists_aberta_idx|duplicate/);
    expect(await tenta("insert into dispatch_lists (client_id, kind, status) values ($1, 'cobranca', 'concluida')", [A.id])).toBe("");
    expect(await tenta("insert into dispatch_lists (client_id, kind, status) values ($1, 'cobranca', 'qualquer')", [A.id])).toMatch(/check/i);
    expect(await tenta("insert into dispatch_lists (client_id, kind) values ($1, 'marketing')", [B.id])).toMatch(/check/i);
  });
  it("item: situação conhecida, um por contato na lista, variáveis objeto de até 4 mil caracteres", async () => {
    const lista = (await db.query("select id from dispatch_lists where client_id = $1 and status = 'aberta'", [A.id])).rows[0].id;
    const i = "insert into dispatch_items (client_id, list_id, contact_id, status, vars) values ($1, $2, $3, $4, $5)";
    expect(await tenta(i, [A.id, lista, CONTATO_A, "enviado", "{}"])).toMatch(/check/i);
    expect(await tenta(i, [A.id, lista, CONTATO_A, "incluido", "[]"])).toMatch(/check/i);
    expect(await tenta(i, [A.id, lista, CONTATO_A, "incluido", JSON.stringify({ x: "y".repeat(4001) })])).toMatch(/check/i);
    expect(await tenta(i, [A.id, lista, CONTATO_A, "incluido", "{}"])).toBe("");
    expect(await tenta(i, [A.id, lista, A.ids.contact, "incluido", "{}"])).toMatch(/duplicate|dispatch_items_list_id_contact_id_key/); // o contato das fixtures já está na lista
  });
  it("o item só aponta para lista, contato e aviso da MESMA empresa", async () => {
    const listaA = (await db.query("select id from dispatch_lists where client_id = $1 and status = 'aberta'", [A.id])).rows[0].id;
    const listaB = (await db.query("select id from dispatch_lists where client_id = $1 and status = 'aberta'", [B.id])).rows[0].id;
    const evB = (await db.query("select id from integration_events where client_id = $1 and external_id = 'aviso-exemplo'", [B.id])).rows[0].id;
    const i = "insert into dispatch_items (client_id, list_id, contact_id, event_id) values ($1, $2, $3, $4)";
    expect(await tenta(i, [A.id, listaB, CONTATO_A, null])).toMatch(/foreign key|_tenant/);
    expect(await tenta(i, [A.id, listaA, B.ids.contact, null])).toMatch(/foreign key|_tenant/);
    expect(await tenta(i, [A.id, listaA, CONTATO_A, evB])).toMatch(/foreign key|_tenant/);
  });
  it("apagar o contato leva o item (exclusão de dados, LGPD); apagar o aviso deixa o item sem o aviso", async () => {
    await comoServidor(async () => {
      const c = (await db.query("insert into contacts (client_id, name, phone) values ($1, 'Apagar', '5527999990003') returning id", [A.id])).rows[0].id as string;
      const ev = await aviso("cobranca.falhou", { contato: c });
      await aplica(ev);
      const d = await aviso("cobranca.falhou");
      await aplica(d);
      await db.query("delete from integration_events where id = $1", [d]);
      expect((await item()).event_id).toBeNull();
      await db.query("delete from contacts where id = $1", [c]);
      expect(await item(c)).toBeUndefined();
    });
  });
});

describe("rollback", () => {
  it("a descida remove as três tabelas, a função, os avisos cobranca.paga e a chave criada em integration_events; subir de novo restaura as policies", async () => {
    await db.query("begin");
    try {
      await db.query("insert into integration_events (client_id, endpoint_id, external_id, event_type, payload) values ($1, $2, 'paga-rb', 'cobranca.paga', '{}')", [A.id, EP_A]);
      await roda(DESCIDA_EVO_RADAR);
      await roda(DESCIDA);
      expect((await db.query("select to_regclass('public.dispatch_items') as a, to_regclass('public.dispatch_lists') as b, to_regclass('public.integration_message_texts') as c")).rows[0]).toEqual({ a: null, b: null, c: null });
      expect(Number((await db.query("select count(*)::int as n from pg_proc where proname = 'cobranca_aplicar_aviso'")).rows[0].n)).toBe(0);
      expect(Number((await db.query("select count(*)::int as n from integration_events where event_type = 'cobranca.paga'")).rows[0].n)).toBe(0);
      expect(Number((await db.query("select count(*)::int as n from pg_constraint where conname = 'integration_events_tenant_key'")).rows[0].n)).toBe(0);
      await db.query("savepoint s");
      expect(await erro(db.query("insert into integration_events (client_id, endpoint_id, external_id, event_type, payload) values ($1, $2, 'p2', 'cobranca.paga', '{}')", [A.id, EP_A]))).toMatch(/check/i);
      await db.query("rollback to savepoint s");
      await roda(SUBIDA);
      expect(Number((await db.query("select count(*)::int as n from pg_policies where tablename = any($1)", [TABELAS])).rows[0].n)).toBe(3);
    } finally { await db.query("rollback"); }
  });
});
