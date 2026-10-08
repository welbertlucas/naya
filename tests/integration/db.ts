// Banco de teste com a mesma interface em dois lugares:
// - no computador: PGlite (Postgres dentro do processo), com os papéis do Supabase simulados;
// - no GitHub Actions: o Supabase completo (TEST_DATABASE_URL), já com as migrações aplicadas.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Rows = Record<string, unknown>[];
export type Result = { rows: Rows; rowCount: number };
export type Who = { user: string } | "anon";

export interface TestDb {
  kind: "pglite" | "supabase";
  query(sql: string, params?: unknown[]): Promise<Result>;
  // Roda como uma pessoa logada (ou visitante) e desfaz tudo no fim.
  as(who: Who, sql: string, params?: unknown[]): Promise<Result>;
  close(): Promise<void>;
  exec?(sql: string): Promise<unknown>; // só no PGlite: roda um script SQL inteiro (várias instruções)
}

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");

// O que o Supabase já traz pronto e o PGlite não: papéis, auth.uid(), auth.users e permissões padrão.
const SUPABASE_STUB = `
create schema if not exists extensions;
create schema if not exists auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create schema if not exists storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public, extensions, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
set search_path = public, extensions;
`;

async function wrapAs(q: (sql: string, params?: unknown[]) => Promise<Result>, who: Who, sql: string, params?: unknown[]) {
  await q("begin");
  try {
    if (who === "anon") {
      await q("set local role anon");
    } else {
      await q("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who.user, role: "authenticated" })]);
      await q("set local role authenticated");
    }
    return await q(sql, params);
  } finally {
    await q("rollback");
  }
}

async function pglite(stopBefore?: string): Promise<TestDb> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { vector } = await import("@electric-sql/pglite-pgvector");
  const { btree_gist } = await import("@electric-sql/pglite/contrib/btree_gist");
  const pg = await PGlite.create({ extensions: { vector, btree_gist } });
  await pg.exec(SUPABASE_STUB);
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql") && (!stopBefore || n < stopBefore)).sort()) {
    await pg.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  }
  const q = async (sql: string, params?: unknown[]) => {
    const r = await pg.query<Record<string, unknown>>(sql, params);
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
  };
  return { kind: "pglite", query: q, as: (w, s, p) => wrapAs(q, w, s, p), close: () => pg.close(), exec: (sql) => pg.exec(sql) };
}

async function supabase(url: string): Promise<TestDb> {
  const { Client } = await import("pg");
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query("set search_path = public, extensions");
  const q = async (sql: string, params?: unknown[]) => {
    const r = await c.query(sql, params);
    return { rows: r.rows as Rows, rowCount: r.rowCount ?? 0 };
  };
  return { kind: "supabase", query: q, as: (w, s, p) => wrapAs(q, w, s, p), close: () => c.end() };
}

// PGlite com as migrações SÓ ATÉ ANTES de `stopBefore` (nome do arquivo): para testar uma migração sobre dados do estado anterior.
export const openPgliteBefore = (stopBefore: string): Promise<TestDb> => pglite(stopBefore);

export function openDb(): Promise<TestDb> {
  const url = process.env.TEST_DATABASE_URL;
  return url ? supabase(url) : pglite();
}

// Espera que o comando seja recusado pelo banco (regra de acesso, trava ou ligação inválida).
export async function rejects(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("O banco aceitou um comando que deveria recusar");
}

// Visitante sem login (anon): o banco só pode (a) devolver nada ou (b) recusar a execução ("permission denied for function/table",
// por exemplo uma função de acesso do RLS). Qualquer outro erro continua sendo erro: não vira "sem dados".
export const PERMISSION_DENIED = /permission denied for (function|table|view|schema) /;
export async function anonRows(p: Promise<Result>): Promise<Rows> {
  try {
    return (await p).rows;
  } catch (e) {
    if (PERMISSION_DENIED.test((e as Error).message)) return [];
    throw e;
  }
}
