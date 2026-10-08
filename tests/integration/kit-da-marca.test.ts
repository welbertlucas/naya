// Kit da marca: isolamento entre empresas na tabela brand_kits e nos arquivos do bucket "marca", e a permissão
// 'configuracoes' controlando a escrita dentro da própria empresa. As telas e a action (configuracoes/marca)
// usam a sessão da pessoa, então o que se testa aqui é a camada de banco de que elas dependem.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonRows, openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

const kit = (clientId: string, name: string) =>
  db.query("insert into brand_kits (client_id, display_name, colors) values ($1, $2, '{\"primary\":\"#112233\"}') on conflict (client_id) do update set display_name = excluded.display_name, colors = excluded.colors", [clientId, name]);
const kitName = async (clientId: string) => (await db.query("select display_name from brand_kits where client_id = $1", [clientId])).rows[0]?.display_name;
const fileExists = async (name: string) => (await db.query("select count(*)::int as n from storage.objects where bucket_id = 'marca' and name = $1", [name])).rows[0].n === 1;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "KA");
  B = await company(db, "KB");
  await kit(A.id, "Kit da A");
  await kit(B.id, "Kit da B");
}, 60000);
afterAll(async () => db?.close());

describe("Kit da marca: tabela brand_kits", () => {
  it("a empresa lê o próprio kit, mas a outra empresa não vê o kit dela", async () => {
    expect((await db.as({ user: A.owner }, "select display_name from brand_kits where client_id = $1", [A.id])).rows).toEqual([{ display_name: "Kit da A" }]);
    expect((await db.as({ user: B.owner }, "select display_name from brand_kits where client_id = $1", [A.id])).rows).toHaveLength(0);
    // Sem filtro nenhum, cada empresa só enxerga a própria linha.
    expect((await db.as({ user: B.owner }, "select client_id from brand_kits")).rows).toEqual([{ client_id: B.id }]);
  });

  it("visitante (sem login) não lê nenhum kit", async () => {
    expect(await anonRows(db.as("anon", "select client_id from brand_kits"))).toHaveLength(0);
  });

  it("a empresa B não altera nem apaga o kit da empresa A", async () => {
    const upd = await db.as({ user: B.owner }, "update brand_kits set display_name = 'hackeado', colors = '{}' where client_id = $1 returning client_id", [A.id]);
    expect(upd.rows).toHaveLength(0);
    const del = await db.as({ user: B.owner }, "delete from brand_kits where client_id = $1 returning client_id", [A.id]);
    expect(del.rows).toHaveLength(0);
    expect(await kitName(A.id)).toBe("Kit da A");
  });

  it("a empresa B não cria nem sobrescreve (upsert) um kit em nome da empresa A, nem de outra sem kit", async () => {
    // A linha da A já existe: o "salvar" da tela é um upsert, que precisa ser barrado também.
    await rejects(db.as({ user: B.owner }, "insert into brand_kits (client_id, display_name) values ($1, 'hackeado') on conflict (client_id) do update set display_name = excluded.display_name", [A.id]));
    expect(await kitName(A.id)).toBe("Kit da A");
    // Empresa sem kit nenhum: criar o primeiro em nome dela também é barrado.
    const semKit = String((await db.query("insert into clients (slug, name, segment) values ($1, 'Empresa sem kit', 'estetica') returning id", [`sem-kit-${Date.now()}`])).rows[0].id);
    await rejects(db.as({ user: B.owner }, "insert into brand_kits (client_id, display_name) values ($1, 'invasor')", [semKit]));
    expect(await kitName(semKit)).toBeUndefined();
  });

  it("não dá para mover o próprio kit para outra empresa (client_id)", async () => {
    await rejects(db.as({ user: B.owner }, "update brand_kits set client_id = $1 where client_id = $2", [A.id, B.id]));
    expect(await kitName(A.id)).toBe("Kit da A");
    expect(await kitName(B.id)).toBe("Kit da B");
  });

  it("dentro da empresa: quem tem 'configuracoes' (dono) grava; a Recepção só lê", async () => {
    // Recepção (conversas, agenda, nps) enxerga o kit (as artes e relatórios usam), mas não escreve.
    expect((await db.as({ user: A.reception }, "select display_name from brand_kits where client_id = $1", [A.id])).rows).toHaveLength(1);
    expect((await db.as({ user: A.reception }, "update brand_kits set display_name = 'recepcao' where client_id = $1 returning client_id", [A.id])).rows).toHaveLength(0);
    expect((await db.as({ user: A.reception }, "delete from brand_kits where client_id = $1 returning client_id", [A.id])).rows).toHaveLength(0);
    expect(await kitName(A.id)).toBe("Kit da A");
    const dono = await db.as({ user: A.owner }, "update brand_kits set slogan = 'novo slogan' where client_id = $1 returning slogan", [A.id]);
    expect(dono.rows).toEqual([{ slogan: "novo slogan" }]);
  });
});

describe("Kit da marca: arquivos do bucket 'marca'", () => {
  it("o bucket só aceita PNG, JPG e WEBP (sem SVG, que pode carregar script)", async () => {
    const r = (await db.query("select allowed_mime_types as m, public from storage.buckets where id = 'marca'")).rows[0] as { m: string[]; public: boolean };
    expect([...r.m].sort()).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(r.public).toBe(true); // leitura pública de propósito: as artes e as páginas dos clientes mostram o logo
  });

  it("quem tem 'configuracoes' envia só para a pasta da própria empresa", async () => {
    const ok = `${A.id}/logo/a.png`;
    await db.as({ user: A.owner }, "insert into storage.objects (bucket_id, name) values ('marca', $1)", [ok]);
    await rejects(db.as({ user: A.owner }, "insert into storage.objects (bucket_id, name) values ('marca', $1)", [`${B.id}/logo/a.png`]));
    // Pasta que não é o id de uma empresa (nem um uuid válido) também é barrada.
    await rejects(db.as({ user: A.owner }, "insert into storage.objects (bucket_id, name) values ('marca', 'qualquer-coisa/a.png')"));
    await rejects(db.as({ user: A.owner }, "insert into storage.objects (bucket_id, name) values ('marca', 'a.png')"));
  });

  it("quem não tem 'configuracoes' (Recepção) e o visitante não enviam nem na pasta da própria empresa", async () => {
    await rejects(db.as({ user: A.reception }, "insert into storage.objects (bucket_id, name) values ('marca', $1)", [`${A.id}/logo/r.png`]));
    await rejects(db.as("anon", "insert into storage.objects (bucket_id, name) values ('marca', $1)", [`${A.id}/logo/anon.png`]));
  });

  it("a empresa A não lista, troca nem apaga os arquivos da empresa B", async () => {
    const alvo = `${B.id}/logo/b.png`;
    const foto = `${B.id}/fotos/b1.jpg`;
    await db.query("insert into storage.objects (bucket_id, name) values ('marca', $1), ('marca', $2)", [alvo, foto]);
    // Não lista: a leitura é pelo endereço público, não pela API autenticada.
    expect((await db.as({ user: A.owner }, "select name from storage.objects where bucket_id = 'marca' and name like $1", [`${B.id}/%`])).rows).toHaveLength(0);
    // Não troca (nem renomeando para a própria pasta) e não apaga.
    expect((await db.as({ user: A.owner }, "update storage.objects set name = $2 where bucket_id = 'marca' and name = $1 returning name", [alvo, `${A.id}/logo/roubado.png`])).rows).toHaveLength(0);
    // DELETE: no PGlite afeta 0 linhas (a RLS esconde o arquivo); no Supabase completo a trava storage.protect_delete()
    // recusa qualquer DELETE direto com o erro 42501. Os dois comportamentos mantêm o arquivo intacto.
    const deleteBarrado = (sql: string, params: unknown[]) =>
      db.as({ user: A.owner }, sql, params).then((r) => r.rows.length, (e) => ((e as { code?: string }).code === "42501" ? 0 : Promise.reject(e)));
    expect(await deleteBarrado("delete from storage.objects where bucket_id = 'marca' and name = $1 returning name", [alvo])).toBe(0);
    expect(await deleteBarrado("delete from storage.objects where bucket_id = 'marca' and name like $1 returning name", [`${B.id}/%`])).toBe(0);
    expect(await fileExists(alvo)).toBe(true);
    expect(await fileExists(foto)).toBe(true);
    expect(await fileExists(`${A.id}/logo/roubado.png`)).toBe(false);
  });

  it("nem o dono da empresa A move um arquivo dele para a pasta da empresa B", async () => {
    const meu = `${A.id}/logo/move.png`;
    await db.query("insert into storage.objects (bucket_id, name) values ('marca', $1)", [meu]);
    // Sem política de leitura para o bucket, o dono nem enxerga o arquivo na API autenticada: o UPDATE afeta 0 linhas.
    // Se um dia ganhar leitura, o WITH CHECK da política "trocar" tem de barrar (erro). Nos dois casos nada se move.
    const moved = await db.as({ user: A.owner }, "update storage.objects set name = $2 where bucket_id = 'marca' and name = $1 returning name", [meu, `${B.id}/logo/move.png`]).then((r) => r.rows.length, () => 0);
    expect(moved).toBe(0);
    expect(await fileExists(meu)).toBe(true);
    expect(await fileExists(`${B.id}/logo/move.png`)).toBe(false);
  });
});
