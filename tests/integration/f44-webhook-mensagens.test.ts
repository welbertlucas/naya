// F44: o formato das linhas que o webhook do gateway grava em messages é aceito pelo banco real (PGlite/Supabase),
// e a mesma mensagem da Evolution (mesmo id no mesmo canal) não entra duas vezes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
beforeAll(async () => {
  db = await openDb();
  A = await company(db, "A");
});
afterAll(() => db.close());

const ins = (dir: string, author: string, kind: string, ext: string, payload: unknown = null) =>
  db.query(
    "insert into messages (client_id, conversation_id, channel_id, direction, author, kind, body, external_id, payload) values ($1, $2, $3, $4, $5, $6, 'x', $7, $8)",
    [A.id, A.ids.conversation, A.ids.channel, dir, author, kind, ext, payload === null ? null : JSON.stringify(payload)],
  );

describe("mensagens gravadas pelo gateway", () => {
  it("cliente (entrada) e equipe pelo celular (saída, origem celular) são aceitos, inclusive sem texto (áudio, imagem, arquivo)", async () => {
    await ins("in", "contato", "texto", "evolution:T1");
    await ins("out", "equipe", "texto", "evolution:T2", { origin: "celular" });
    for (const [i, k] of ["audio", "imagem", "arquivo"].entries()) await ins("in", "contato", k, `evolution:M${i}`);
    const r = await db.query("select author, direction, payload->>'origin' as origin from messages where external_id = 'evolution:T2'");
    expect(r.rows[0]).toEqual({ author: "equipe", direction: "out", origin: "celular" });
  });
  it("o mesmo id no mesmo canal é recusado (23505); o mesmo id em outro canal da empresa não colide", async () => {
    await ins("in", "contato", "texto", "evolution:DUP");
    expect(await rejects(ins("in", "contato", "texto", "evolution:DUP"))).toMatch(/duplicate|unique/i);
    const ch2 = String((await db.query("insert into channels (client_id, kind, name, external_id) values ($1, 'whatsapp_gateway', 'Outro', $2) returning id", [A.id, `gw-${A.id}`])).rows[0].id);
    const conv2 = String((await db.query("insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning id", [A.id, A.ids.contact, ch2])).rows[0].id);
    await db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, external_id) values ($1, $2, $3, 'in', 'contato', 'x', 'evolution:DUP')", [A.id, conv2, ch2]);
  });
});
