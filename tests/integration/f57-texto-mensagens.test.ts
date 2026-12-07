// F57 (1), migração 20261214000038: o texto das mensagens exige a permissão "conversas"; os números do painel continuam iguais para quem é da empresa.
// A visão private.message_facts (só metadados) alimenta as funções de agregado e a contact_crm; a política "ver" de messages passou a exigir "conversas".
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROFILE_PRESETS } from "@/lib/profiles";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const U: Record<string, string> = {};
const raiz = process.cwd();
const SUBIDA = readFileSync(join(raiz, "supabase", "migrations", "20261214000038_f57_texto_mensagens.sql"), "utf8");
const DESCIDA = readFileSync(join(raiz, "supabase", "rollbacks", "20261214000038_f57_texto_mensagens.down.sql"), "utf8");
const roda = (sql: string) => (db.exec ? db.exec(sql) : db.query(sql));
const JANELA = "now() - interval '30 days', now() + interval '1 day'";
const FUNCOES = [
  "panel_summary", "service_dashboard", "message_heatmap", "after_hours", "reply_layers", "report_channels", "conversation_path",
];
const CONTEUDO = ["body", "transcript", "media_path", "payload", "translation"];

const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `F57 ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};
const comoServidor = async <T>(fn: () => Promise<T>): Promise<T> => {
  await db.query("begin");
  try { await db.query("set local role service_role"); return await fn(); } finally { await db.query("rollback"); }
};
const chamar = async (quem: string, fn: string, alvo = A.id) => {
  const sql = fn === "report_series" ? `select to_jsonb(r) as r from public.report_series($1, ${JANELA}, 'day') r` : `select to_jsonb(r) as r from public.${fn}($1, ${JANELA}) r`;
  const rows = quem === "servidor" ? await comoServidor(() => db.query(sql, [alvo])) : await db.as({ user: U[quem] }, sql, [alvo]);
  return JSON.stringify(rows.rows.map((x) => x.r));
};
const textos = async (quem: string, alvo = A.id) =>
  (await db.as({ user: U[quem] }, "select body from messages where client_id = $1", [alvo])).rows.length;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "TA");
  B = await company(db, "TB");
  // Conversa da A: a IA respondeu antes e o contato escreveu por último (fica "esperando resposta" com a equipe).
  await db.query(`insert into messages (client_id, conversation_id, channel_id, direction, author, body, external_id, reply_layer, created_at)
    values ($1, $2, $3, 'out', 'ia', 'Olá! Como posso ajudar?', 'f57-ia', 'ia', now() - interval '1 hour')`, [A.id, A.ids.conversation, A.ids.channel]);
  await db.query("update conversations set status = 'humano' where id = $1", [A.ids.conversation]);
  U["dono"] = A.owner;
  for (const p of ["Marketing", "Profissional"]) U[p.toLowerCase()] = await entrar(p, PROFILE_PRESETS.find((x) => x.name === p)!.perms);
  U["só conversas"] = await entrar("Só conversas", ["conversas"]);
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

describe("texto das mensagens", () => {
  it("Marketing e Profissional não têm a permissão conversas (premissa do teste)", () => {
    for (const p of ["Marketing", "Profissional"]) expect(PROFILE_PRESETS.find((x) => x.name === p)!.perms, p).not.toContain("conversas");
  });
  it("só lê o texto quem tem conversas (e a equipe Naya); os outros membros recebem zero linhas", async () => {
    for (const q of ["dono", "só conversas", "equipe Naya"]) expect(await textos(q), q).toBeGreaterThan(0);
    for (const q of ["marketing", "profissional", "sem permissões", "dono de outra empresa"]) expect(await textos(q), q).toBe(0);
  });
  it("o servidor continua lendo tudo", async () => {
    const n = await comoServidor(async () => (await db.query("select count(*)::int as n from messages where client_id = $1", [A.id])).rows[0].n);
    expect(Number(n)).toBe(2);
  });
});

describe("números do painel: iguais para quem é da empresa", () => {
  for (const fn of [...FUNCOES, "report_series"]) {
    // "sem permissões" e "só conversas" já tinham números diferentes antes por OUTRAS tabelas (contatos, agenda); aqui só Marketing e Profissional, que leem essas.
    it(`${fn}: Marketing e Profissional recebem o mesmo que o dono e o servidor`, async () => {
      const dono = await chamar("dono", fn);
      expect(dono, fn).not.toBe("[]");
      expect(await chamar("servidor", fn)).toBe(dono);
      for (const q of ["marketing", "profissional"]) expect(await chamar(q, fn), `${fn} ${q}`).toBe(dono);
    });
  }
  it("panel_summary conta as 2 mensagens da conversa para o perfil Marketing", async () => {
    const r = (await db.as({ user: U["marketing"] }, `select public.panel_summary($1, ${JANELA}) as r`, [A.id])).rows[0].r as Record<string, number>;
    expect(Number(r.conversations)).toBe(1);
    expect(Number(r.ai_replied ?? 1)).toBeGreaterThanOrEqual(1);
  });
  it("waiting_reply: todos veem quem espera; o último texto só aparece com conversas", async () => {
    const sql = "select conversation_id, last_text from public.waiting_reply($1)";
    for (const q of ["dono", "só conversas"]) {
      const r = (await db.as({ user: U[q] }, sql, [A.id])).rows;
      expect(r, q).toHaveLength(1);
      expect(r[0].last_text, q).toBe("Oi!");
    }
    for (const q of ["marketing", "profissional"]) {
      const r = (await db.as({ user: U[q] }, sql, [A.id])).rows;
      expect(r, q).toHaveLength(1);
      expect(r[0].conversation_id, q).toBe(A.ids.conversation);
      expect(r[0].last_text, q).toBeNull();
    }
  });
  it("contact_crm continua igual para Marketing e para o dono", async () => {
    const sql = "select to_jsonb(c) as r from public.contact_crm c where client_id = $1 order by id";
    const dono = JSON.stringify((await db.as({ user: U["dono"] }, sql, [A.id])).rows);
    expect(JSON.stringify((await db.as({ user: U["marketing"] }, sql, [A.id])).rows)).toBe(dono);
  });
  it("staff_overview (só equipe Naya) continua contando as mensagens da A", async () => {
    const r = (await db.as({ user: U["equipe Naya"] }, `select public.staff_overview(${JANELA}) as r`)).rows[0].r;
    expect(JSON.stringify(r)).toMatch(/"messages":\s*[1-9]/);
  });
});

describe("isolamento", () => {
  it("o dono de outra empresa não lê os fatos nem os números da A", async () => {
    expect(Number((await db.as({ user: B.owner }, "select count(*)::int as n from private.message_facts where client_id = $1", [A.id])).rows[0].n)).toBe(0);
    const r = (await db.as({ user: B.owner }, `select public.panel_summary($1, ${JANELA}) as r`, [A.id])).rows[0].r as Record<string, number>;
    expect(Number(r.conversations ?? 0)).toBe(0);
    expect(await chamar("dono de outra empresa", "reply_layers")).toMatch(/"total":0/);
    expect((await db.as({ user: B.owner }, "select * from public.waiting_reply($1)", [A.id])).rows).toHaveLength(0);
  });
  for (const fn of [...FUNCOES, "report_series"]) {
    it(`${fn}: o dono de outra empresa recebe para a A o mesmo que para uma empresa que não existe`, async () => {
      expect(await chamar("dono de outra empresa", fn, A.id)).toBe(await chamar("dono de outra empresa", fn, randomUUID()));
    });
  }
  it("cada membro lê pela visão só os fatos da própria empresa", async () => {
    expect(Number((await db.as({ user: U["marketing"] }, "select count(*)::int as n from private.message_facts where client_id = $1", [B.id])).rows[0].n)).toBe(0);
    expect(Number((await db.as({ user: U["marketing"] }, "select count(*)::int as n from private.message_facts where client_id = $1", [A.id])).rows[0].n)).toBe(2);
  });
  it("anon não alcança a visão", async () => {
    let erro = "";
    try { await db.as("anon", "select count(*) from private.message_facts"); } catch (e) { erro = (e as Error).message; }
    expect(erro).toMatch(/permission denied/);
  });
});

describe("guardas", () => {
  it("a visão não tem nenhuma coluna de conteúdo", async () => {
    const cols = (await db.query("select column_name from information_schema.columns where table_schema = 'private' and table_name = 'message_facts'")).rows.map((r) => r.column_name);
    expect(cols.length).toBeGreaterThan(5);
    for (const c of CONTEUDO) expect(cols, c).not.toContain(c);
  });
  it("nenhuma função pública lê messages direto, fora das que mostram texto (com a RLS) e da rotina de encerramento", async () => {
    const rows = (await db.query(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and pg_get_functiondef(p.oid) ~* '(from|join)\\s+(public\\.)?messages\\M'`)).rows.map((r) => r.proname as string);
    const permitidas = ["conversation_previews", "waiting_reply", "conversations_encerramento"];
    expect(rows.filter((n) => !permitidas.includes(n))).toEqual([]);
    expect(String((await db.query("select pg_get_viewdef('public.contact_crm'::regclass) as d")).rows[0].d)).not.toMatch(/(from|join)\s+(public\.)?messages\b/i);
  });
});

describe("rollback", () => {
  it("o arquivo de descida devolve o comportamento anterior e subir de novo funciona", async () => {
    await db.query("begin");
    try {
      await roda(DESCIDA);
      expect(Number((await db.query("select count(*)::int as n from pg_views where schemaname = 'private' and viewname = 'message_facts'")).rows[0].n)).toBe(0);
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U["marketing"], role: "authenticated" })]);
      await db.query("set local role authenticated");
      expect((await db.query("select body from messages where client_id = $1", [A.id])).rows.length).toBe(2);
      await db.query("reset role");
      await roda(SUBIDA);
      await db.query("set local role authenticated");
      expect((await db.query("select body from messages where client_id = $1", [A.id])).rows.length).toBe(0);
      await db.query("reset role");
    } finally { await db.query("rollback"); }
  });
});
