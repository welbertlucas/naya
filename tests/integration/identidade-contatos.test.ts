// Identidade de contato: fusão segura (preserva todas as relações, arquiva quem tem histórico protegido, recusa quando não dá para preservar),
// permissões e isolamento entre empresas, e log de auditoria.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

const n = async (sql: string, p: unknown[]) => Number((await db.query(sql, p)).rows[0].n);
async function contact(c: Company, name: string, extra: Record<string, string | null> = {}) {
  const r = await db.query("insert into contacts (client_id, name, phone, email, cpf, source) values ($1, $2, $3, $4, $5, 'outro') returning id", [c.id, name, extra.phone ?? null, extra.email ?? null, extra.cpf ?? null]);
  return String(r.rows[0].id);
}

beforeAll(async () => { db = await openDb(); A = await company(db, "IA"); B = await company(db, "IB"); }, 90000);
afterAll(async () => db?.close());

describe("fusão segura de contatos", () => {
  it("move TODAS as relações para o contato que fica e apaga o antigo (sem histórico protegido)", async () => {
    const keep = await contact(A, "Maria Souza", { phone: "5511911110001" });
    const dup = await contact(A, "Maria S.", { email: "maria@x.com" });
    await db.query("insert into contact_identities (client_id, contact_id, channel_kind, external_id) values ($1, $2, 'telegram', $3)", [A.id, dup, `tg-${randomUUID()}`]);
    await db.query("insert into contact_memory (client_id, contact_id, fact) values ($1, $2, 'gosta de manhã')", [A.id, dup]);
    const conv = String((await db.query("insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning id", [A.id, dup, A.ids.channel])).rows[0].id);
    const appt = String((await db.query("insert into appointments (client_id, contact_id, offering_id, professional_id, starts_at, ends_at) values ($1, $2, $3, $4, now() + interval '5 days', now() + interval '5 days 1 hour') returning id", [A.id, dup, A.ids.offering, A.ids.professional])).rows[0].id);
    await db.query("insert into sales (client_id, contact_id, appointment_id, amount) values ($1, $2, $3, 100)", [A.id, dup, appt]);
    await db.query("insert into crm_tasks (client_id, contact_id, kind, reason, message) values ($1, $2, 'contato_equipe', 'x', 'y')", [A.id, dup]);
    await db.query("update contacts set tags = '{vip}', notes = 'nota do antigo' where id = $1", [dup]);

    const r = (await db.query("select merge_contacts_core($1, $2, 'Teste', '{}') as r", [keep, dup])).rows[0].r as { modo: string };
    expect(r.modo).toBe("apagado");
    expect(await n("select count(*)::int n from contacts where id = $1", [dup])).toBe(0);
    for (const t of ["conversations", "appointments", "contact_memory", "contact_identities", "sales", "crm_tasks"]) {
      expect(await n(`select count(*)::int n from ${t} where contact_id = $1`, [keep]), t).toBeGreaterThan(0);
    }
    expect(await n("select count(*)::int n from messages where conversation_id = $1", [conv])).toBe(0); // (sem mensagens neste teste; a conversa é que importa)
    const c = (await db.query("select phone, email, tags, notes from contacts where id = $1", [keep])).rows[0];
    expect(c.phone).toBe("5511911110001");
    expect(c.email).toBe("maria@x.com"); // vazio do que fica é preenchido
    expect(c.tags).toContain("vip");
    expect(String(c.notes)).toContain("nota do antigo");
    const log = (await db.query("select mode, merged_by_name, snapshot from contact_merge_log where duplicate_id = $1", [dup])).rows[0];
    expect(log.mode).toBe("apagado");
    expect(log.merged_by_name).toBe("Teste");
    expect((log.snapshot as { name: string }).name).toBe("Maria S.");
  });

  it("conflito de dado: o que fica vence, a menos que a equipe escolha o do outro, campo a campo", async () => {
    const keep = await contact(A, "Ana Lima", { email: "ana@a.com" });
    const dup = await contact(A, "Ana L.", { email: "ana@b.com" });
    await db.query("select merge_contacts_core($1, $2, 'Teste', $3::jsonb)", [keep, dup, JSON.stringify({ email: "duplicate" })]);
    expect((await db.query("select email, name from contacts where id = $1", [keep])).rows[0]).toMatchObject({ email: "ana@b.com", name: "Ana Lima" });
  });

  it("com histórico protegido de questionário: o antigo é ARQUIVADO (mesclado em X), não apagado, e some das listas", async () => {
    const keep = await contact(A, "Beto Dias", { phone: "5511911110002" });
    const dup = await contact(A, "Beto D.");
    const q = String((await db.query("insert into questionnaires (client_id, name) values ($1, 'PAR-Q') returning id", [A.id])).rows[0].id);
    const v = String((await db.query("insert into questionnaire_versions (questionnaire_id, client_id, title, questions) values ($1, $2, 'PAR-Q', '[]') returning id", [q, A.id])).rows[0].id);
    const resp = String((await db.query("insert into questionnaire_responses (client_id, questionnaire_id, version_id, contact_id) values ($1, $2, $3, $4) returning id", [A.id, q, v, dup])).rows[0].id);
    const r = (await db.query("select merge_contacts_core($1, $2, 'Teste', '{}') as r", [keep, dup])).rows[0].r as { modo: string };
    expect(r.modo).toBe("arquivado");
    const d = (await db.query("select merged_into, merged_at, merged_by_name, phone, email, cpf, tags from contacts where id = $1", [dup])).rows[0];
    expect(d.merged_into).toBe(keep);
    expect(d.merged_by_name).toBe("Teste");
    expect(d.phone).toBeNull(); // libera o telefone/e-mail/CPF para o contato principal
    // a resposta continua ligada ao cadastro antigo (histórico imutável preservado)
    expect(await n("select count(*)::int n from questionnaire_responses where id = $1 and contact_id = $2", [resp, dup])).toBe(1);
    // some das listas normais
    expect(await n("select count(*)::int n from contact_crm where id = $1", [dup])).toBe(0);
    expect(await n("select count(*)::int n from contact_crm where id = $1", [keep])).toBe(1);
  });

  it("não funde quando não dá para preservar: máquina repetida, indicador duplicado… e nada é alterado", async () => {
    const keep = await contact(A, "Caio");
    const dup = await contact(A, "Caio S.");
    const prog = String((await db.query("insert into referral_programs (client_id, name, reward_type) values ($1, 'P', 'brinde') returning id", [A.id])).rows[0].id);
    await db.query("insert into referrers (client_id, program_id, contact_id, code) values ($1, $2, $3, $4), ($1, $2, $5, $6)", [A.id, prog, keep, `K${randomUUID().slice(0, 6).toUpperCase()}`, dup, `D${randomUUID().slice(0, 6).toUpperCase()}`]);
    await db.query("insert into contact_memory (client_id, contact_id, fact) values ($1, $2, 'fato')", [A.id, dup]);
    const msg = await rejects(db.query("select merge_contacts_core($1, $2, 'Teste', '{}')", [keep, dup]));
    expect(msg).toMatch(/Não dá para mesclar/);
    expect(await n("select count(*)::int n from contact_memory where contact_id = $1", [dup])).toBe(1); // nada andou
    expect(await n("select count(*)::int n from contacts where id = $1", [dup])).toBe(1);
  });

  it("recusa contatos de empresas diferentes e o mesmo contato", async () => {
    const a = await contact(A, "Dora");
    const b = await contact(B, "Dora B");
    expect(await rejects(db.query("select merge_contacts_core($1, $2, 'Teste', '{}')", [a, b]))).toMatch(/mesma empresa/);
    expect(await rejects(db.query("select merge_contacts_core($1, $1, 'Teste', '{}')", [a]))).toMatch(/dois contatos diferentes/);
  });

  it("permissão: quem não tem 'clientes' (ou é de outra empresa) não mescla nem vê a prévia", async () => {
    const keep = await contact(A, "Edu");
    const dup = await contact(A, "Edu S.");
    const outsider = B.owner;
    expect(await rejects(db.as({ user: outsider }, "select merge_contacts($1, $2, '{}')", [keep, dup]))).toMatch(/sem acesso/);
    expect(await rejects(db.as({ user: outsider }, "select merge_contacts_preview($1, $2)", [keep, dup]))).toMatch(/sem acesso/);
    expect(await rejects(db.as({ user: A.owner }, "select merge_contacts_core($1, $2, 'x', '{}')", [keep, dup]))).toMatch(/permission denied|permiss/i); // só o servidor
    const p = (await db.as({ user: A.owner }, "select merge_contacts_preview($1, $2) as p", [keep, dup])).rows[0].p as { mover: object };
    expect(p.mover).toBeTruthy();
    expect(await n("select count(*)::int n from contacts where id = $1", [dup])).toBe(1); // a prévia não altera nada
  });

  it("auditoria: a fusão e a resolução de contato ficam registradas e isoladas por empresa", async () => {
    expect(await n("select count(*)::int n from contact_merge_log where client_id = $1", [A.id])).toBeGreaterThan(0);
    // a empresa B só enxerga o registro de exemplo dela (1), nunca os da A
    const seen = (await db.as({ user: B.owner }, "select count(*)::int n from contact_merge_log")).rows[0].n;
    expect(Number(seen)).toBe(1);
    const seenA = (await db.as({ user: A.owner }, "select count(*)::int n from contact_merge_log where client_id <> $1", [A.id])).rows[0].n;
    expect(Number(seenA)).toBe(0);
  });
});
