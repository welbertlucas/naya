// Etiquetas como cadastro próprio: nome único (sem acento/maiúscula), criar/editar/juntar/arquivar/excluir, proteção de quem está em uso
// (Máquinas, campanhas, filtros salvos), contagens, ação em lote (cria a etiqueta nova ao adicionar), permissão e isolamento entre empresas.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let noClients: string; // só 'conversas': não mexe em contatos

const n = async (sql: string, p: unknown[] = []) => Number((await db.query(sql, p)).rows[0].n);
const asOwner = (c: Company, sql: string, p: unknown[] = []) => db.as({ user: c.owner }, sql, p);
// Como o dono, com efeito persistente (as() desfaz): abre transação, roda e confirma.
async function ownerDo(c: Company, sql: string, p: unknown[] = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: c.owner, role: "authenticated" })]);
    await db.query("set local role authenticated");
    const r = await db.query(sql, p);
    await db.query("reset role");
    await db.query("commit");
    return r;
  } catch (e) { await db.query("rollback"); throw e; }
}
async function contact(c: Company, name: string, tags: string[] = []) {
  return String((await db.query("insert into contacts (client_id, name, tags, source) values ($1, $2, $3, 'outro') returning id", [c.id, name, tags])).rows[0].id);
}
const tagId = async (c: Company, name: string) => String((await db.query("select id from tags where client_id = $1 and name = $2", [c.id, name])).rows[0].id);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "TA");
  B = await company(db, "TB");
  noClients = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [noClients, `sem-${noClients.slice(0, 6)}@teste.naya`]);
  const role = String((await db.query("insert into roles (client_id, name, perms) values ($1, 'Só conversas', '{conversas}') returning id", [A.id])).rows[0].id);
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Sem contatos')", [A.id, noClients, role]);
}, 90000);
afterAll(async () => db?.close());

describe("registro de etiquetas", () => {
  it("criar: nome oficial em minúsculas; repetido (mesmo com acento/maiúscula) é recusado", async () => {
    await ownerDo(A, "select tag_create($1, 'Orçamento Enviado', '#ff0000', 'quem recebeu preço')", [A.id]);
    const t = (await db.query("select name, color, description, origin from tags where client_id = $1 and name_key = 'orcamento enviado'", [A.id])).rows[0];
    expect(t).toMatchObject({ name: "orçamento enviado", color: "#ff0000", description: "quem recebeu preço", origin: "usuario" });
    expect(await rejects(ownerDo(A, "select tag_create($1, 'ORCAMENTO enviado')", [A.id]))).toMatch(/Já existe a etiqueta/);
    expect(await rejects(ownerDo(A, "select tag_create($1, '   ')", [A.id]))).toMatch(/Escreva o nome/);
  });

  it("etiqueta nova usada em um contato (IA, conversa, importação) entra no registro sozinha e com o nome oficial", async () => {
    await db.query("insert into tags (client_id, name, name_key) values ($1, 'vip', 'vip') on conflict do nothing", [A.id]);
    const c = await contact(A, "Fulana", ["VIP", "novidade"]);
    expect((await db.query("select tags from contacts where id = $1", [c])).rows[0].tags).toEqual(["vip", "novidade"]);
    const t = (await db.query("select origin from tags where client_id = $1 and name = 'novidade'", [A.id])).rows[0];
    expect(t.origin).toBe("automatico");
    // sem duplicar por acento
    const d = await contact(A, "Beltrana", ["Novidade", "NOVIDADE"]);
    expect((await db.query("select tags from contacts where id = $1", [d])).rows[0].tags).toEqual(["novidade"]);
  });

  it("visão geral traz contagem de contatos e de uso em Máquinas, campanhas e filtros salvos", async () => {
    await db.query("insert into tags (client_id, name, name_key) values ($1, 'usada', 'usada') on conflict do nothing", [A.id]);
    await db.query("insert into automations (client_id, kind, name, channels, email_template_id, audience, schedule) values ($1, 'email_marketing', 'Reativar usadas', '{email}', (select id from email_templates where client_id = $1 and is_default), '{\"tags_any\":[\"usada\"]}', '{\"mode\":\"agora\"}')", [A.id]);
    await db.query("insert into campaigns (client_id, name, status, audience) values ($1, 'Camp usada', 'rascunho', '{\"tags\":[\"usada\"]}')", [A.id]);
    await db.query("insert into crm_filters (client_id, name, conditions) values ($1, 'Filtro usada', '{\"tags_any\":[\"usada\"]}')", [A.id]);
    await contact(A, "Com usada", ["usada"]);
    const rows = (await asOwner(A, "select name, contatos, maquinas, campanhas, filtros, archived from tags_overview($1)", [A.id])).rows;
    const t = rows.find((r) => r.name === "usada")!;
    expect(Number(t.contatos)).toBe(1);
    expect([t.maquinas, t.campanhas, t.filtros]).toEqual([1, 1, 1]);
    expect(t.archived).toBe(false);
  });

  it("dependência: renomear, juntar e excluir etiqueta em uso é recusado e diz onde ajustar", async () => {
    const id = await tagId(A, "usada");
    const other = await tagId(A, "vip");
    expect(await rejects(ownerDo(A, "select tag_update($1, $2, 'outro nome', '#000000', null)", [A.id, id]))).toMatch(/Máquinas: Reativar usadas.*campanhas: Camp usada.*filtros salvos: Filtro usada/);
    expect(await rejects(ownerDo(A, "select tag_merge($1, $2, $3)", [A.id, id, other]))).toMatch(/Não dá para juntar/);
    expect(await rejects(ownerDo(A, "select tag_delete($1, $2)", [A.id, id]))).toMatch(/Não dá para excluir/);
    // nada mudou
    expect(await n("select count(*)::int n from contacts where client_id = $1 and 'usada' = any (tags)", [A.id])).toBe(1);
    // cor e descrição podem mudar mesmo em uso
    await ownerDo(A, "select tag_update($1, $2, 'usada', '#123456', 'ainda em uso')", [A.id, id]);
    expect((await db.query("select color, description from tags where id = $1", [id])).rows[0]).toMatchObject({ color: "#123456", description: "ainda em uso" });
  });

  it("renomear, juntar, arquivar e excluir (sem uso) atualizam os contatos", async () => {
    await ownerDo(A, "select tag_create($1, 'rascunho1')", [A.id]);
    await ownerDo(A, "select tag_create($1, 'rascunho2')", [A.id]);
    const c1 = await contact(A, "R1", ["rascunho1"]);
    const c2 = await contact(A, "R2", ["rascunho2"]);
    const r1 = await tagId(A, "rascunho1"), r2 = await tagId(A, "rascunho2");
    // renomear
    const changed = Number((await ownerDo(A, "select tag_update($1, $2, 'primeiro', '', null) as n", [A.id, r1])).rows[0].n);
    expect(changed).toBe(1);
    expect((await db.query("select tags from contacts where id = $1", [c1])).rows[0].tags).toEqual(["primeiro"]);
    expect(await rejects(ownerDo(A, "select tag_update($1, $2, 'Primeiro', '', null)", [A.id, r2]))).toMatch(/Já existe a etiqueta/); // nome único
    // juntar r2 em r1
    expect(Number((await ownerDo(A, "select tag_merge($1, $2, $3) as n", [A.id, r2, r1])).rows[0].n)).toBe(1);
    expect((await db.query("select tags from contacts where id = $1", [c2])).rows[0].tags).toEqual(["primeiro"]);
    expect(await n("select count(*)::int n from tags where id = $1", [r2])).toBe(0);
    // arquivar mantém nos contatos
    await ownerDo(A, "select tag_archive($1, $2, true)", [A.id, r1]);
    expect((await db.query("select archived_at is not null as a from tags where id = $1", [r1])).rows[0].a).toBe(true);
    expect((await db.query("select tags from contacts where id = $1", [c1])).rows[0].tags).toEqual(["primeiro"]);
    // excluir tira dos contatos e apaga o registro
    expect(Number((await ownerDo(A, "select tag_delete($1, $2) as n", [A.id, r1])).rows[0].n)).toBe(2);
    expect((await db.query("select tags from contacts where id = $1", [c1])).rows[0].tags).toEqual([]);
    expect(await n("select count(*)::int n from tags where id = $1", [r1])).toBe(0);
  });
});

describe("ação em lote", () => {
  it("adicionar cria a etiqueta nova, só mexe em quem não tinha, e remover tira só de quem tinha", async () => {
    const a = await contact(A, "Lote A"), b = await contact(A, "Lote B", ["lote"]), c = await contact(A, "Lote C");
    const added = Number((await ownerDo(A, "select contacts_tag_apply($1, 'Lote', $2::uuid[], false) as n", [A.id, [a, b, c]])).rows[0].n);
    expect(added).toBe(2); // o B já tinha
    expect(await n("select count(*)::int n from tags where client_id = $1 and name = 'lote'", [A.id])).toBe(1);
    const novo = Number((await ownerDo(A, "select contacts_tag_apply($1, 'brandnew', $2::uuid[], false) as n", [A.id, [a]])).rows[0].n);
    expect(novo).toBe(1);
    expect(await n("select count(*)::int n from tags where client_id = $1 and name = 'brandnew' and origin = 'usuario'", [A.id])).toBe(1); // criada na hora, pela pessoa
    const removed = Number((await ownerDo(A, "select contacts_tag_apply($1, 'lote', $2::uuid[], true) as n", [A.id, [a, b, c]])).rows[0].n);
    expect(removed).toBe(3);
    expect(await n("select count(*)::int n from contacts where id = any ($1::uuid[]) and 'lote' = any (tags)", [[a, b, c]])).toBe(0);
  });

  it("não mexe em contato de outra empresa nem em contato mesclado/arquivado", async () => {
    const mine = await contact(A, "Minha");
    const theirs = await contact(B, "Deles");
    await ownerDo(A, "select contacts_tag_apply($1, 'invasao', $2::uuid[], false)", [A.id, [mine, theirs]]);
    expect((await db.query("select tags from contacts where id = $1", [theirs])).rows[0].tags).toEqual([]);
    const gone = await contact(A, "Arquivada");
    await db.query("update contacts set merged_into = $1 where id = $2", [mine, gone]);
    await ownerDo(A, "select contacts_tag_apply($1, 'invasao', $2::uuid[], false)", [A.id, [gone]]);
    expect((await db.query("select tags from contacts where id = $1", [gone])).rows[0].tags).toEqual([]);
  });
});

describe("permissão e isolamento", () => {
  it("sem a permissão de contatos (ou de outra empresa) nada funciona", async () => {
    const t = await tagId(A, "vip");
    for (const who of [noClients, B.owner]) {
      expect(await rejects(db.as({ user: who }, "select tag_create($1, 'x')", [A.id]))).toMatch(/sem acesso/);
      expect(await rejects(db.as({ user: who }, "select tag_delete($1, $2)", [A.id, t]))).toMatch(/sem acesso/);
      expect(await rejects(db.as({ user: who }, "select contacts_tag_apply($1, 'x', '{}'::uuid[], false)", [A.id]))).toMatch(/sem acesso/);
      expect(await rejects(db.as({ user: who }, "select * from tags_overview($1)", [A.id]))).toMatch(/sem acesso/);
    }
    // e as funções de apoio só o servidor chama
    await rejects(db.as({ user: A.owner }, "select tag_usage($1, 'vip')", [A.id]));
  });
  it("a empresa B só enxerga as próprias etiquetas", async () => {
    const seen = (await db.as({ user: B.owner }, "select distinct client_id from tags")).rows.map((r) => r.client_id);
    expect(seen).toEqual([B.id]);
    expect(await rejects(db.as({ user: A.owner }, "insert into tags (client_id, name, name_key) values ($1, 'direto', 'direto')", [A.id]))).toMatch(/row-level security|permission denied/i); // escrita só pelas funções
  });
});

describe("exportação: auditoria e permissão", () => {
  it("export_log: ninguém grava pelo painel (só o servidor, depois de checar a permissão), e quem lê é só a empresa dona", async () => {
    expect(await rejects(db.as({ user: A.owner }, "insert into export_log (client_id, dataset, scope, record_count) values ($1, 'contatos', 'todos', 1)", [A.id]))).toMatch(/row-level security|permission denied/i);
    expect(await rejects(db.as({ user: A.owner }, "insert into contact_resolution_log (client_id, origin, action, classe) values ($1, 'canal', 'criado', 'novo')", [A.id]))).toMatch(/row-level security|permission denied/i); // auditoria de identidade também só pelo servidor
    // editar/apagar registro existente não é possível (sem política = nenhuma linha afetada)
    expect(Number((await db.as({ user: A.owner }, "with u as (update export_log set record_count = 0 returning 1) select count(*)::int n from u")).rows[0].n)).toBe(0);
    expect(Number((await db.as({ user: A.owner }, "with d as (delete from export_log returning 1) select count(*)::int n from d")).rows[0].n)).toBe(0);
    const seenB = (await db.as({ user: B.owner }, "select distinct client_id from export_log")).rows.map((r) => r.client_id);
    expect(seenB).toEqual([B.id]);
    // a recepção não tem acesso a configurações: não lê a auditoria
    expect((await db.as({ user: A.reception }, "select id from export_log")).rows).toHaveLength(0);
  });
});
