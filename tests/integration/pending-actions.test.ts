// Achado de segurança IA-01: a confirmação de um pedido da IA (agendar/desmarcar) precisa revalidar a
// empresa e a permissão de agenda na hora da decisão — nunca reaproveitar a checagem de quando o pedido foi
// criado — e nunca pode ser executada duas vezes. Isso é regra de acesso do banco (RLS), por isso testado
// aqui, contra um Postgres de verdade, e não só com um "banco" simulado em memória.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonRows, openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

const create = async (client: string, payload: Record<string, unknown>) => {
  const r = await db.query(
    `insert into pending_actions (client_id, kind, label, payload, requested_by, requested_by_name)
     values ($1, 'agendar', 'Agendar Carla', $2, 'mcp', 'Claude') returning id`,
    [client, JSON.stringify(payload)],
  );
  return String(r.rows[0].id);
};
// Mesma "reivindicação atômica" que decidePendingAction faz: só um pedido pendente (da própria empresa,
// dentro do prazo) vira aprovado/recusado; conta quantas linhas o UPDATE realmente mudou. "returning" também
// deixa provar que o gatilho, não a aplicação, é quem preenche decided_by_user_id.
const claim = (who: { user: string } | "anon", id: string, client: string, decision: "aprovada" | "recusada" = "aprovada") =>
  db.as(who, `update pending_actions set status = $3, decided_by_name = 'Alguém'
              where id = $1 and client_id = $2 and status = 'pendente' and expires_at > now()
              returning decided_by_user_id, status`, [id, client, decision]);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "A");
  B = await company(db, "B");
}, 60000);

afterAll(async () => db?.close());

describe("Confirmação de pedidos da IA (pending_actions)", () => {
  it("o dono confirma um pedido da própria empresa", async () => {
    const id = await create(A.id, { kind: "agendar", label: "x", contactId: A.ids.contact, startsAt: "2026-12-01T13:00:00-03:00", durationMin: 60, professionalId: null, offeringId: null });
    const r = await claim({ user: A.owner }, id, A.id);
    expect(r.rowCount).toBe(1);
  });

  it("um pedido de uma empresa não pode ser confirmado no contexto de outra (mesmo pelo dono da outra)", async () => {
    const id = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    // B tenta confirmar um pedido que não é da empresa dele — nem acha a linha (client_id não bate no where,
    // e a regra de acesso também não deixaria ler a linha de outra empresa).
    const rB = await claim({ user: B.owner }, id, B.id);
    expect(rB.rowCount).toBe(0);
    // O pedido continua intocado, disponível para a empresa A de verdade.
    const rA = await claim({ user: A.owner }, id, A.id);
    expect(rA.rowCount).toBe(1);
  });

  it("um pedido já decidido não pode ser decidido de novo (sem execução duplicada)", async () => {
    // db.as desfaz tudo no fim da chamada (não serve para ver o efeito de uma reivindicação na próxima
    // tentativa); aqui, o que se prova é a trava "status = 'pendente'" em si, não a regra de acesso — então
    // as duas tentativas usam db.query, com o efeito real da primeira persistindo para a segunda.
    const id = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    const sql = `update pending_actions set status = 'aprovada', decided_at = now() where id = $1 and status = 'pendente' and expires_at > now()`;
    const first = await db.query(sql, [id]);
    const second = await db.query(sql, [id]);
    expect(first.rowCount).toBe(1);
    expect(second.rowCount).toBe(0);
  });

  it("um pedido expirado não pode mais ser confirmado", async () => {
    const r = await db.query(
      `insert into pending_actions (client_id, kind, label, payload, requested_by, expires_at)
       values ($1, 'agendar', 'x', '{}', 'mcp', now() - interval '1 minute') returning id`,
      [A.id],
    );
    const id = String(r.rows[0].id);
    const claimed = await claim({ user: A.owner }, id, A.id);
    expect(claimed.rowCount).toBe(0);
  });

  it("quem não é da empresa não confirma nada, mesmo pedido válido", async () => {
    const nobody = (await db.query("insert into auth.users (id, email) values (gen_random_uuid(), 'fora@teste.naya') returning id")).rows[0].id as string;
    const id = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    const r = await claim({ user: String(nobody) }, id, A.id);
    expect(r.rowCount).toBe(0);
    // Continua disponível para quem tem acesso de verdade.
    expect((await claim({ user: A.owner }, id, A.id)).rowCount).toBe(1);
  });

  it("perder a permissão de agenda DEPOIS do pedido criado, mas ANTES de confirmar, impede a execução", async () => {
    // Perfil próprio para este teste (não mexe no "Recepção" compartilhado pelos outros testes deste arquivo):
    // começa com 'agenda', vale para criar o pedido, depois é revogado antes da tentativa de confirmar.
    const roleId = (await db.query("insert into roles (client_id, name, perms) values ($1, 'Temporário', '{agenda}') returning id", [A.id])).rows[0].id as string;
    const userId = (await db.query("insert into auth.users (id, email) values (gen_random_uuid(), 'temp@teste.naya') returning id")).rows[0].id as string;
    await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Temporário')", [A.id, userId, roleId]);
    const id = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });

    await db.query("update roles set perms = '{}' where id = $1", [roleId]); // perde o acesso à agenda

    const afterRevoke = await claim({ user: String(userId) }, id, A.id);
    expect(afterRevoke.rowCount).toBe(0); // a permissão é conferida na hora da decisão, não na hora do pedido
    expect((await claim({ user: A.owner }, id, A.id)).rowCount).toBe(1); // continua disponível para quem tem acesso
  });

  it("visitante sem login não confirma nada", async () => {
    const id = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    expect(await anonRows(claim("anon", id, A.id))).toHaveLength(0);
  });

  it("confirmar registra o decided_by_user_id de quem confirmou de verdade", async () => {
    const id = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    const r = await claim({ user: A.owner }, id, A.id, "aprovada");
    expect(r.rows[0].decided_by_user_id).toBe(A.owner);
    expect(r.rows[0].status).toBe("aprovada");
  });

  it("recusar também registra o decided_by_user_id de quem recusou", async () => {
    const id = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    const r = await claim({ user: A.reception }, id, A.id, "recusada");
    expect(r.rows[0].decided_by_user_id).toBe(A.reception);
    expect(r.rows[0].status).toBe("recusada");
  });

  it("um usuário não consegue informar outro decided_by_user_id — o gatilho sempre usa a sessão de verdade", async () => {
    const id = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    // Tentativa de forjar: manda decided_by_user_id = B.owner no próprio UPDATE, confirmando como A.owner.
    const r = await db.as({ user: A.owner },
      `update pending_actions set status = 'aprovada', decided_by_user_id = $2
       where id = $1 and client_id = $3 and status = 'pendente' returning decided_by_user_id`,
      [id, B.owner, A.id]);
    expect(r.rows[0].decided_by_user_id).toBe(A.owner); // nunca o valor forjado
    expect(r.rows[0].decided_by_user_id).not.toBe(B.owner);
  });

  it("transições que pulam ou voltam etapas são rejeitadas pelo banco, não só pelo código", async () => {
    const id1 = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    await expect(rejects(db.query("update pending_actions set status = 'executada' where id = $1", [id1])))
      .resolves.toMatch(/Transição de status não permitida/);

    const id2 = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    await db.query("update pending_actions set status = 'aprovada' where id = $1", [id2]);
    await expect(rejects(db.query("update pending_actions set status = 'pendente' where id = $1", [id2])))
      .resolves.toMatch(/Transição de status não permitida/);

    const id3 = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    await db.query("update pending_actions set status = 'recusada' where id = $1", [id3]);
    await expect(rejects(db.query("update pending_actions set status = 'aprovada' where id = $1", [id3])))
      .resolves.toMatch(/Transição de status não permitida/);
  });

  it("o fluxo normal continua funcionando: pendente → aprovada → executada, e pendente → recusada", async () => {
    const id1 = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    await db.query("update pending_actions set status = 'aprovada' where id = $1", [id1]);
    const done = await db.query("update pending_actions set status = 'executada', executed_at = now() where id = $1 returning status", [id1]);
    expect(done.rows[0].status).toBe("executada");

    const id2 = await create(A.id, { kind: "desmarcar", label: "x", appointmentId: A.ids.appointment });
    const recusado = await db.query("update pending_actions set status = 'recusada' where id = $1 returning status", [id2]);
    expect(recusado.rows[0].status).toBe("recusada");
  });
});
