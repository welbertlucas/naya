// F58: a permissão "equipe" (Usuários e permissões) não equivale a ser dono. Quem tem "equipe" sem ser dono não cria, não dá,
// não tira e não apaga o perfil de dono (pela API direta, que é o que a tela usa por baixo); o dono, a equipe Naya e o servidor podem.
// O resto do trabalho de quem tem "equipe" segue igual (perfis comuns, convites comuns, setor e nome de quem é dono).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, staffUser, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let manager: string; // perfil "Gestão de usuários" (equipe, sem ser dono) na empresa A
let ownerRoleA: string;
let ownerRoleB: string;
let commonRoleA: string;
let staff: string;

const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0];
const asManager = (sql: string, p: unknown[] = []) => db.as({ user: manager }, sql, p);
const asOwner = (sql: string, p: unknown[] = []) => db.as({ user: A.owner }, sql, p);
const OWNER_ONLY = /Só o dono da empresa/;

async function newUser(tag: string) {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${tag}-${id.slice(0, 6)}@teste.naya`]);
  return id;
}

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "DA");
  B = await company(db, "DB");
  ownerRoleA = String((await one("select id from roles where client_id = $1 and is_owner", [A.id])).id);
  ownerRoleB = String((await one("select id from roles where client_id = $1 and is_owner", [B.id])).id);
  commonRoleA = String((await one("select id from roles where client_id = $1 and name = 'Atendente'", [A.id])).id);
  const mgrRole = String((await one("insert into roles (client_id, name, perms) values ($1, 'Gestão de usuários', '{equipe}') returning id", [A.id])).id);
  manager = await newUser("gestor");
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Gestor')", [A.id, manager, mgrRole]);
  staff = await staffUser(db);
}, 90000);
afterAll(async () => db?.close());

describe("F58: quem tem 'equipe' sem ser dono", () => {
  it("não se dá o perfil de dono (nem a outro login)", async () => {
    expect(await rejects(asManager("update members set role_id = $1 where client_id = $2 and user_id = $3", [ownerRoleA, A.id, manager]))).toMatch(OWNER_ONLY);
    const other = await newUser("segundo-login");
    expect(await rejects(asManager("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Eu de novo')", [A.id, other, ownerRoleA]))).toMatch(OWNER_ONLY);
  });
  it("não marca um perfil como dono nem cria um perfil de dono", async () => {
    expect(await rejects(asManager("update roles set is_owner = true where id = $1", [commonRoleA]))).toMatch(OWNER_ONLY);
    expect(await rejects(asManager("insert into roles (client_id, name, perms, is_owner) values ($1, 'Dono 2', '{}', true)", [A.id]))).toMatch(OWNER_ONLY);
  });
  it("não mexe no perfil de dono (nome, permissões, apagar)", async () => {
    expect(await rejects(asManager("update roles set name = 'Ex-dono' where id = $1", [ownerRoleA]))).toMatch(OWNER_ONLY);
    expect(await rejects(asManager("delete from roles where id = $1", [ownerRoleA]))).toMatch(OWNER_ONLY);
  });
  it("não rebaixa nem remove o dono", async () => {
    expect(await rejects(asManager("update members set role_id = $1 where client_id = $2 and user_id = $3", [commonRoleA, A.id, A.owner]))).toMatch(OWNER_ONLY);
    expect(await rejects(asManager("delete from members where client_id = $1 and user_id = $2", [A.id, A.owner]))).toMatch(OWNER_ONLY);
    expect((await one("select role_id from members where client_id = $1 and user_id = $2", [A.id, A.owner])).role_id).toBe(ownerRoleA);
  });
  it("não cria convite com o perfil de dono nem troca um convite para ele", async () => {
    expect(await rejects(asManager("insert into invites (client_id, role_id, email) values ($1, $2, 'convidado@exemplo.com')", [A.id, ownerRoleA]))).toMatch(OWNER_ONLY);
    const inv = String((await one("insert into invites (client_id, role_id, email) values ($1, $2, 'convidado@exemplo.com') returning id", [A.id, commonRoleA])).id);
    expect(await rejects(asManager("update invites set role_id = $1 where id = $2", [ownerRoleA, inv]))).toMatch(OWNER_ONLY);
  });
  it("continua fazendo o trabalho de sempre: perfis comuns, convites comuns, nome e setor de quem é dono", async () => {
    const r = await asManager("insert into roles (client_id, name, perms) values ($1, 'Caixa', '{agenda}') returning id", [A.id]);
    expect(r.rowCount).toBe(1);
    const someone = await newUser("atendente");
    expect((await asManager("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Ana') returning id", [A.id, someone, commonRoleA])).rowCount).toBe(1);
    expect((await asManager("insert into invites (client_id, role_id, email) values ($1, $2, 'convidado@exemplo.com') returning id", [A.id, commonRoleA])).rowCount).toBe(1);
    expect((await asManager("update members set name = 'Dona Maria' where client_id = $1 and user_id = $2 returning id", [A.id, A.owner])).rowCount).toBe(1);
    expect((await asManager("update roles set perms = '{agenda,clientes}' where id = $1 returning id", [commonRoleA])).rowCount).toBe(1);
  });
});

describe("F58: quem pode mexer no que é de dono", () => {
  it("o dono dá e tira o perfil de dono, e convida como dono", async () => {
    expect((await asOwner("update members set role_id = $1 where client_id = $2 and user_id = $3 returning id", [ownerRoleA, A.id, manager])).rowCount).toBe(1);
    expect((await asOwner("insert into invites (client_id, role_id, email) values ($1, $2, 'convidado@exemplo.com') returning id", [A.id, ownerRoleA])).rowCount).toBe(1);
    expect((await asOwner("update members set role_id = $1 where client_id = $2 and user_id = $3 returning id", [commonRoleA, A.id, A.reception])).rowCount).toBe(1);
  });
  it("a equipe Naya e o servidor também (criação de empresa e cadastro pelo convite continuam funcionando)", async () => {
    expect((await db.as({ user: staff }, "update members set role_id = $1 where client_id = $2 and user_id = $3 returning id", [ownerRoleA, A.id, manager])).rowCount).toBe(1);
    // A equipe Naya logada cria a empresa pelo painel: os perfis padrão (com o de dono) nascem sem esbarrar na trava.
    expect((await db.as({ user: staff }, "insert into clients (slug, name, segment) values ($1, 'Pelo painel', 'academia') returning id", [`painel-${randomUUID().slice(0, 8)}`])).rowCount).toBe(1);
    const c = String((await one("insert into clients (slug, name, segment) values ($1, 'Empresa nova', 'academia') returning id", [`nova-${randomUUID().slice(0, 8)}`])).id);
    expect((await one("select count(*)::int as n from roles where client_id = $1 and is_owner", [c])).n).toBe(1);
    const u = await newUser("dono-novo");
    const ownerRole = String((await one("select id from roles where client_id = $1 and is_owner", [c])).id);
    await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Dono novo')", [c, u, ownerRole]);
  });
  it("o dono de uma empresa não mexe no dono de outra", async () => {
    expect((await asOwner("update members set role_id = $1 where client_id = $2 and user_id = $3 returning id", [ownerRoleB, B.id, B.reception])).rowCount).toBe(0);
    expect((await asOwner("update roles set name = 'Invadido' where id = $1 returning id", [ownerRoleB])).rowCount).toBe(0);
    expect(await rejects(asOwner("insert into invites (client_id, role_id, email) values ($1, $2, 'convidado@exemplo.com')", [B.id, ownerRoleB]))).toBeTruthy();
    expect((await one("select name from roles where id = $1", [ownerRoleB])).name).toBe("Dono");
  });
});
