// Travas do banco que protegem o atendimento: horário duplo, mensagem repetida, status que volta, envio repetido.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "T");
}, 60000);
afterAll(async () => db?.close());

describe("Travas do banco", () => {
  it("empresa nova já nasce com perfis, configurações e IA no modo sistema", async () => {
    const roles = (await db.query("select name from roles where client_id = $1 order by name", [A.id])).rows.map((r) => r.name);
    expect(roles).toEqual(["Atendente", "Dono", "Gerente", "Recepção"]);
    const ai = (await db.query("select chat_provider from ai_settings where client_id = $1", [A.id])).rows[0];
    expect(ai.chat_provider).toBe("sistema");
    expect((await db.query("select assistant_name from client_settings where client_id = $1", [A.id])).rows[0].assistant_name).toBe("Naya");
  });

  it("nunca dois atendimentos ao mesmo tempo com o mesmo profissional", async () => {
    const ins = (start: string, end: string) =>
      db.query("insert into appointments (client_id, contact_id, professional_id, starts_at, ends_at) values ($1, $2, $3, $4, $5)", [A.id, A.ids.contact, A.ids.professional, start, end]);
    await rejects(ins("2026-10-01 13:30-03", "2026-10-01 14:30-03"));
    await ins("2026-10-01 14:00-03", "2026-10-01 15:00-03"); // encosta no fim do outro: pode
    await db.query("update appointments set status = 'cancelado' where id = $1", [A.ids.appointment]);
    await ins("2026-10-01 13:00-03", "2026-10-01 14:00-03"); // horário cancelado fica livre
  });

  it("a mesma mensagem do canal não é gravada duas vezes", async () => {
    await rejects(db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, external_id) values ($1, $2, $3, 'in', 'contato', 'Oi!', 'm1')", [A.id, A.ids.conversation, A.ids.channel]));
  });

  it("o status de entrega nunca volta para trás", async () => {
    await db.query("update messages set delivery_status = 'lida' where id = $1", [A.ids.message]);
    await db.query("update messages set delivery_status = 'entregue' where id = $1", [A.ids.message]);
    expect((await db.query("select delivery_status from messages where id = $1", [A.ids.message])).rows[0].delivery_status).toBe("lida");
  });

  it("o mesmo cliente não aparece duas vezes no mesmo canal nem com o mesmo telefone", async () => {
    await rejects(db.query("insert into contact_identities (client_id, contact_id, channel_kind, external_id) values ($1, $2, 'simulado', 'carla')", [A.id, A.ids.contact]));
    await rejects(db.query("insert into contacts (client_id, phone) values ($1, '5511987654321')", [A.id]));
    await rejects(db.query("insert into contacts (client_id, phone) values ($1, '11987654321')", [A.id])); // fora do formato padrão
  });

  it("cada envio de automação é registrado uma vez só", async () => {
    await rejects(db.query("insert into automation_runs (client_id, automation_id, contact_id, appointment_id, due_at) values ($1, $2, $3, $4, now())", [A.id, A.ids.automation, A.ids.contact, A.ids.appointment]));
    await db.query("insert into automation_runs (client_id, automation_id, contact_id, due_at) values ($1, $2, $3, now())", [A.id, A.ids.automation, A.ids.contact]);
    await rejects(db.query("insert into automation_runs (client_id, automation_id, contact_id, due_at) values ($1, $2, $3, now())", [A.id, A.ids.automation, A.ids.contact]));
  });

  it("busca por palavras em português já funciona nos trechos do Cérebro", async () => {
    const r = await db.query("select count(*)::int as n from brain_chunks where client_id = $1 and fts @@ plainto_tsquery('portuguese', 'atendimento sábado')", [A.id]);
    expect(r.rows[0].n).toBe(1);
  });
});
