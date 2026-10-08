// F08: exclusão de contato (LGPD). O contato e os dados ligados a ele saem de vez; o histórico das conversas (conversas, mensagens,
// notas e mídia) fica, sem contato. A operação oficial é delete_contact: aqui se prova o que sai, o que fica, quem pode e a auditoria.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;

type Out = { log_id: string; storage_paths: string[]; result: Record<string, number> };

// Executa delete_contact como esse usuário e GRAVA (o db.as sempre desfaz). Cada teste usa uma empresa própria.
async function deleteAs(user: string, contact: string): Promise<Out> {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
    await db.query("set local role authenticated");
    const r = await db.query("select public.delete_contact($1) as r", [contact]);
    await db.query("commit");
    return r.rows[0].r as Out;
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}

const n = async (sql: string, params: unknown[] = []) => Number((await db.query(sql, params)).rows[0].n);
const exists = async (id: string) => (await n("select count(*)::int as n from contacts where id = $1", [id])) > 0;

async function member(c: Company, name: string, perms: string[]) {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${name}-${id.slice(0, 6)}@teste.naya`]);
  const role = String((await db.query("insert into roles (client_id, name, perms) values ($1, $2, $3) returning id", [c.id, `Perfil ${name}-${id.slice(0, 4)}`, perms])).rows[0].id);
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [c.id, id, role, name]);
  return id;
}

// Empresa com um contato "completo" (o do fixtures) mais: foto, uma segunda conversa aberta, mídia, nota, venda e automações gerenciadas.
async function scenario(tag: string) {
  const c = await company(db, tag);
  const contact = c.ids.contact;
  const photo = `${c.id}/${contact}.jpg`;
  await db.query("update contacts set photo_path = $2, email = 'carla@exemplo.com', cpf = '12345678900', birthday = '1990-05-01', notes = 'alérgica a látex' where id = $1", [contact, photo]);
  // Conversa aberta com mídia e uma encerrada (histórico).
  const media = `${c.id}/${c.ids.conversation}/${randomUUID()}.ogg`;
  await db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, kind, body, media_path, transcript) values ($1, $2, $3, 'in', 'contato', 'audio', '🎤 Áudio', $4, 'quero marcar uma limpeza')", [c.id, c.ids.conversation, c.ids.channel, media]);
  const closed = String((await db.query("insert into conversations (client_id, contact_id, channel_id, status, closed_at) values ($1, $2, $3, 'encerrada', now() - interval '3 days') returning id", [c.id, contact, c.ids.channel])).rows[0].id);
  await db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body) values ($1, $2, $3, 'in', 'contato', 'Mensagem antiga')", [c.id, closed, c.ids.channel]);
  // Automações gerenciadas de NPS e de encerramento (criadas com a empresa): encerrar a conversa pela exclusão NÃO pode criar execução nenhuma.
  expect(await n("select count(*)::int as n from automations where client_id = $1 and managed and kind in ('nps', 'encerramento')", [c.id])).toBe(2); // já nascem com a empresa
  return { c, contact, photo, media, closed };
}

beforeAll(async () => {
  db = await openDb();
}, 60000);
afterAll(async () => db?.close());

describe("F08: exclusão de contato, caso feliz", () => {
  it("apaga o contato e o que é dele; conversas, mensagens, notas, mídia e vendas ficam", async () => {
    const { c, contact, photo, media, closed } = await scenario("F8A");
    const before = {
      convs: await n("select count(*)::int as n from conversations where client_id = $1", [c.id]),
      msgs: await n("select count(*)::int as n from messages where client_id = $1", [c.id]),
      notes: await n("select count(*)::int as n from conversation_notes where client_id = $1", [c.id]),
      sales: await n("select count(*)::int as n from sales where client_id = $1", [c.id]),
    };
    expect(before.convs).toBe(2);
    const friend = c.ids.friend; // outra pessoa, indicada pela Carla: o contato dela NÃO é apagado

    const out = await deleteAs(c.owner, contact);

    // O que sai
    expect(await exists(contact)).toBe(false);
    for (const [table, col] of [
      ["contact_identities", "contact_id"], ["contact_memory", "contact_id"], ["crm_tasks", "contact_id"], ["appointments", "contact_id"], ["nps_responses", "contact_id"],
      ["nps_invites", "contact_id"], ["survey_invites", "contact_id"], ["questionnaire_responses", "contact_id"], ["questionnaire_assignments", "contact_id"],
      ["questionnaire_acceptances", "contact_id"], ["automation_runs", "contact_id"], ["email_individual_sends", "contact_id"], ["referrers", "contact_id"],
      ["contact_resolution_log", "contact_id"],
    ]) expect(await n(`select count(*)::int as n from ${table} where ${col} = $1`, [contact]), `${table}.${col}`).toBe(0);
    expect(await n("select count(*)::int as n from questionnaire_answers where response_id = $1", [c.ids.questionnaireResponse])).toBe(0);
    expect(await n("select count(*)::int as n from survey_responses where id = $1", [c.ids.surveyResponse])).toBe(0);
    expect(await n("select count(*)::int as n from survey_answers where response_id = $1", [c.ids.surveyResponse])).toBe(0);
    expect(await n("select count(*)::int as n from nps_answers where response_id = $1", [c.ids.nps])).toBe(0);
    expect(await n("select count(*)::int as n from referrals where referrer_id = $1", [c.ids.referrer])).toBe(0);
    expect(await exists(friend)).toBe(true);

    // O que fica
    expect(await n("select count(*)::int as n from conversations where client_id = $1", [c.id])).toBe(before.convs);
    expect(await n("select count(*)::int as n from conversations where client_id = $1 and contact_id is null", [c.id])).toBe(before.convs);
    expect(await n("select count(*)::int as n from messages where client_id = $1", [c.id])).toBe(before.msgs);
    expect(await n("select count(*)::int as n from conversation_notes where client_id = $1", [c.id])).toBe(before.notes);
    expect(await n("select count(*)::int as n from messages where media_path = $1 and transcript = 'quero marcar uma limpeza'", [media])).toBe(1);
    expect(await n("select count(*)::int as n from sales where client_id = $1 and contact_id is null", [c.id])).toBe(before.sales);

    // Conversa aberta foi encerrada pelo motivo certo; a que já estava encerrada não mudou; nada foi criado pelas automações.
    const open = (await db.query("select status, close_reason, closed_by_name, closed_at from conversations where id = $1", [c.ids.conversation])).rows[0];
    expect(open).toMatchObject({ status: "encerrada", close_reason: "contato_excluido", closed_by_name: "Dona" });
    expect(open.closed_at).not.toBeNull();
    expect((await db.query("select close_reason from conversations where id = $1", [closed])).rows[0].close_reason).toBeNull();
    expect(await n("select count(*)::int as n from automation_runs where client_id = $1 and conversation_id = any ($2)", [c.id, [c.ids.conversation, closed]])).toBe(0);

    // Foto devolvida para o servidor remover do Storage
    expect(out.storage_paths).toEqual([photo]);
    expect(out.result).toMatchObject({ cadastros: 1, conversas_preservadas: 2, conversas_encerradas: 1, vendas_preservadas_sem_contato: 1 });
  });

  it("auditoria: uma linha, com quem executou e contagens, sem dado pessoal", async () => {
    const { c, contact } = await scenario("F8B");
    const out = await deleteAs(c.owner, contact);
    const rows = (await db.query("select * from contact_deletion_log where client_id = $1 and contact_id = $2", [c.id, contact])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: out.log_id, deleted_by_user_id: c.owner, deleted_by_name: "Dona", operation: "delete_contact" });
    expect(rows[0].deleted_at).not.toBeNull();
    const text = JSON.stringify(rows[0]).toLowerCase();
    for (const pii of ["carla", "5511987654321", "carla@exemplo.com", "12345678900", "alérgica", "prefere horários", "quero marcar"]) expect(text, pii).not.toContain(pii);
    expect(Object.keys(rows[0].result as object)).toEqual(expect.arrayContaining(["cadastros", "conversas_preservadas", "arquivos_a_remover"]));
    // O dono lê o log da própria empresa; a empresa B e quem não tem a permissão, não.
    const other = await company(db, "F8B2");
    expect((await db.as({ user: c.owner }, "select count(*)::int as n from contact_deletion_log where contact_id = $1", [contact])).rows[0].n).toBe(1);
    expect((await db.as({ user: other.owner }, "select count(*)::int as n from contact_deletion_log where contact_id = $1", [contact])).rows[0].n).toBe(0);
    expect((await db.as({ user: c.reception }, "select count(*)::int as n from contact_deletion_log where contact_id = $1", [contact])).rows[0].n).toBe(0);
  });

  it("contato sem conversa e contato com várias conversas", async () => {
    const c = await company(db, "F8C");
    const solo = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Sem conversa', '5511911112222') returning id", [c.id])).rows[0].id);
    const out = await deleteAs(c.owner, solo);
    expect(out.result).toMatchObject({ cadastros: 1, conversas_preservadas: 0 });
    expect(out.storage_paths).toEqual([]);
    expect(await exists(solo)).toBe(false);

    const { c: d, contact } = await scenario("F8D");
    const extra = String((await db.query("insert into conversations (client_id, contact_id, channel_id, status) values ($1, $2, $3, 'humano') returning id", [d.id, contact, d.ids.channel])).rows[0].id);
    const out2 = await deleteAs(d.owner, contact);
    expect(out2.result).toMatchObject({ conversas_preservadas: 3, conversas_encerradas: 2 });
    expect(await n("select count(*)::int as n from conversations where id = $1 and status = 'encerrada' and contact_id is null", [extra])).toBe(1);
  });
});

describe("F08: integridade depois da exclusão", () => {
  it("nenhuma FK deixa linha apontando para o contato apagado; a conversa abre sem contato e pode ser reaberta e fechada sem criar automação", async () => {
    const { c, contact } = await scenario("F8E");
    await deleteAs(c.owner, contact);
    const fks = (await db.query(
      `select c.conrelid::regclass::text as t, a.attname as col from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       where c.contype = 'f' and c.confrelid = 'public.contacts'::regclass and array_length(c.conkey, 1) = 1`,
    )).rows;
    expect(fks.length).toBeGreaterThan(15);
    for (const f of fks) expect(await n(`select count(*)::int as n from ${f.t} where ${f.col} = $1`, [contact]), `${f.t}.${f.col}`).toBe(0);

    // A conversa abre (dono lê) com contato nulo, e as mensagens e a nota continuam acessíveis.
    const conv = (await db.as({ user: c.owner }, "select id, contact_id, status from conversations where id = $1", [c.ids.conversation])).rows[0];
    expect(conv).toMatchObject({ contact_id: null });
    expect((await db.as({ user: c.owner }, "select count(*)::int as n from messages where conversation_id = $1", [c.ids.conversation])).rows[0].n).toBeGreaterThan(0);
    expect((await db.as({ user: c.owner }, "select count(*)::int as n from conversation_notes where conversation_id = $1", [c.ids.conversation])).rows[0].n).toBe(1);
    expect((await db.as({ user: c.owner }, "select count(*)::int as n from conversations c left join contacts k on k.id = c.contact_id where c.client_id = $1", [c.id])).rows[0].n).toBe(2);

    // Os gatilhos de encerramento não quebram nem criam execução quando a conversa não tem contato.
    await db.query("update conversations set status = 'humano' where id = $1", [c.ids.conversation]);
    await db.query("update conversations set status = 'ia' where id = $1", [c.ids.conversation]);
    await db.query("update conversations set status = 'encerrada' where id = $1", [c.ids.conversation]);
    expect(await n("select count(*)::int as n from automation_runs where conversation_id = $1", [c.ids.conversation])).toBe(0);

    // Relatórios e funções de métricas seguem rodando.
    await db.as({ user: c.owner }, "select public.panel_summary($1, now() - interval '30 days', now() + interval '1 day')", [c.id]);
    await db.as({ user: c.owner }, "select * from public.waiting_reply($1)", [c.id]);
  });

  it("fusão: apaga também os duplicados arquivados e os registros de mesclagem; a foto herdada pelo outro cadastro não é removida", async () => {
    const { c, contact, photo } = await scenario("F8F");
    // Duplicado arquivado da mesma pessoa, com foto própria e um snapshot (cópia do cadastro) no log de mesclagem.
    const dupPhoto = `${c.id}/${randomUUID()}.jpg`;
    const dup = String((await db.query(
      "insert into contacts (client_id, name, phone, photo_path, merged_into, merged_at, merged_by_name) values ($1, 'Carla (antiga)', '5511900000000', $2, $3, now(), 'Dona') returning id",
      [c.id, dupPhoto, contact])).rows[0].id);
    await db.query("insert into contact_merge_log (client_id, survivor_id, duplicate_id, mode, snapshot) values ($1, $2, $3, 'arquivado', $4)", [c.id, contact, dup, JSON.stringify({ name: "Carla (antiga)", phone: "5511900000000" })]);
    // Outro cadastro (a amiga) passou a usar a MESMA foto do contato que será apagado: o arquivo tem que ficar.
    await db.query("update contacts set photo_path = $2 where id = $1", [c.ids.friend, photo]);

    const out = await deleteAs(c.owner, contact);
    expect(await exists(contact)).toBe(false);
    expect(await exists(dup)).toBe(false);
    expect(await n("select count(*)::int as n from contact_merge_log where client_id = $1 and (survivor_id = $2 or duplicate_id = $3)", [c.id, contact, dup])).toBe(0);
    expect(await n("select count(*)::int as n from contact_merge_log where client_id = $1", [c.id])).toBe(0); // inclusive a linha de exemplo do fixtures
    expect(out.storage_paths).toEqual([dupPhoto]); // a foto compartilhada com a amiga fica
    expect(out.result).toMatchObject({ cadastros: 2 });
  });

  it("fusão real: o registro de mesclagem do sobrevivente (snapshot do duplicado) some junto", async () => {
    const c = await company(db, "F8G");
    const dup = String((await db.query("insert into contacts (client_id, name, phone) values ($1, 'Carla duplicada', '5511955554444') returning id", [c.id])).rows[0].id);
    const merged = (await db.query("select public.merge_contacts_core($1, $2, 'Dona', '{}') as r", [c.ids.contact, dup])).rows[0].r as { modo: string };
    expect(merged.modo).toBe("apagado");
    expect(await n("select count(*)::int as n from contact_merge_log where survivor_id = $1 and snapshot ->> 'name' = 'Carla duplicada'", [c.ids.contact])).toBe(1);
    await deleteAs(c.owner, c.ids.contact);
    expect(await n("select count(*)::int as n from contact_merge_log where snapshot::text ilike '%Carla duplicada%' or snapshot::text like '%5511955554444%'")).toBe(0);
  });
});

describe("F08: segurança", () => {
  it("só quem tem a permissão excluir_contatos consegue; clientes, recepção, outra empresa e visitante não", async () => {
    const { c, contact } = await scenario("F8H");
    const other = await company(db, "F8H2");
    const comClientes = await member(c, "atendente", ["clientes", "conversas", "nps", "radar", "agenda"]);
    const comExcluir = await member(c, "lgpd", ["excluir_contatos"]);

    for (const user of [c.reception, comClientes, other.owner]) {
      expect(await rejects(deleteAs(user, contact))).toMatch(/sem acesso a este contato/);
      expect(await exists(contact)).toBe(true);
    }
    expect(await rejects(db.as("anon", "select public.delete_contact($1)", [contact]))).toMatch(/permission denied for function delete_contact/);
    expect(await rejects(deleteAs(c.owner, randomUUID()))).toMatch(/sem acesso a este contato/); // id que não existe: mesma resposta
    // Contato de outra empresa: o dono da A não alcança.
    expect(await rejects(deleteAs(c.owner, other.ids.contact))).toMatch(/sem acesso a este contato/);
    expect(await exists(other.ids.contact)).toBe(true);
    expect(await n("select count(*)::int as n from contact_deletion_log where client_id in ($1, $2)", [c.id, other.id])).toBe(2); // só as linhas de exemplo do fixtures

    // Quem tem a permissão específica consegue, mesmo sem 'clientes'.
    await deleteAs(comExcluir, contact);
    expect(await exists(contact)).toBe(false);
  });

  it("DELETE e TRUNCATE direto em contacts foram fechados para anon e authenticated; a função é o caminho oficial", async () => {
    const { c, contact } = await scenario("F8I");
    expect(await rejects(db.as({ user: c.owner }, "delete from contacts where id = $1", [contact]))).toMatch(/permission denied for table contacts/);
    expect(await rejects(db.as("anon", "delete from contacts where id = $1", [contact]))).toMatch(/permission denied/);
    expect(await rejects(db.as({ user: c.owner }, "truncate contacts"))).toMatch(/permission denied for table contacts/);
    expect(await exists(contact)).toBe(true);
    // Nada de PUBLIC/anon na função; authenticated e service_role executam.
    const g = (await db.query(
      `select has_function_privilege('anon', 'public.delete_contact(uuid)', 'execute') as anon, has_function_privilege('authenticated', 'public.delete_contact(uuid)', 'execute') as auth,
              has_function_privilege('service_role', 'public.delete_contact(uuid)', 'execute') as svc`,
    )).rows[0];
    expect(g).toEqual({ anon: false, auth: true, svc: true });
  });

  it("recusa a exclusão de um duplicado arquivado: tem que ser feita no cadastro ativo", async () => {
    const { c, contact } = await scenario("F8J");
    const dup = String((await db.query("insert into contacts (client_id, name, merged_into, merged_at) values ($1, 'Duplicado', $2, now()) returning id", [c.id, contact])).rows[0].id);
    expect(await rejects(deleteAs(c.owner, dup))).toMatch(/Exclua a partir do cadastro ativo/);
    expect(await exists(dup)).toBe(true);
    expect(await exists(contact)).toBe(true);
  });

  it("a mesclagem e o servidor continuam funcionando sem o DELETE direto", async () => {
    const c = await company(db, "F8K");
    const dup = String((await db.query("insert into contacts (client_id, name) values ($1, 'Outra') returning id", [c.id])).rows[0].id);
    const r = (await db.as({ user: c.owner }, "select public.merge_contacts($1, $2, '{}') as r", [c.ids.contact, dup]));
    expect((r.rows[0].r as { modo: string }).modo).toBe("apagado");
    // service_role (usado por contact-resolve) ainda apaga.
    await db.query("begin");
    try {
      await db.query("set local role service_role");
      const del = await db.query("delete from contacts where id = $1", [dup]);
      expect(del.rowCount).toBe(1);
    } finally {
      await db.query("rollback");
    }
  });
});
