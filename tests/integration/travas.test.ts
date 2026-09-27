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

describe("Histórico do Cérebro", () => {
  it("toda mudança feita pelo painel fica registrada com quem mudou, e a busca é atualizada", async () => {
    const r = await db.as({ user: A.owner }, "update brain_items set answer = 'Seg a sex, 8h às 20h' where id = $1 returning id", [A.ids.item]);
    expect(r.rowCount).toBe(1);
    // db.as desfaz no fim; repete como servidor com a mesma pessoa para conferir o registro.
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: A.owner })]);
    await db.query("update brain_items set answer = 'Seg a sex, 8h às 20h' where id = $1", [A.ids.item]);
    await db.query("select set_config('request.jwt.claims', '', false)");
    const h = (await db.query("select action, user_id, before->>'answer' as antes, after->>'answer' as depois from brain_history where item_id = $1 order by id desc limit 1", [A.ids.item])).rows[0];
    expect(h).toEqual({ action: "alterou", user_id: A.owner, antes: "Seg a sáb, 9h às 18h", depois: "Seg a sex, 8h às 20h" });
    const chunk = (await db.query("select content from brain_chunks where item_id = $1", [A.ids.item])).rows;
    expect(chunk).toEqual([{ content: "Horário: Seg a sex, 8h às 20h" }]);
  });

  it("ninguém do painel grava histórico falso", async () => {
    await rejects(db.as({ user: A.owner }, "insert into brain_history (client_id, action) values ($1, 'criou')", [A.id]));
  });
});

describe("Apagar empresa", () => {
  it("apaga tudo da empresa, inclusive o Cérebro, sem travar no histórico", async () => {
    const C = await company(db, "Z");
    await db.query("delete from clients where id = $1", [C.id]);
    expect((await db.query("select count(*)::int as n from brain_items where client_id = $1", [C.id])).rows[0].n).toBe(0);
  });
});
