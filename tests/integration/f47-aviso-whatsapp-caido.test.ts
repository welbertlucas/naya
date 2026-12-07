// F47 (fatia 2), migração 20261214000034: gatilho que marca desde quando o WhatsApp por QR caiu e limpa ao reconectar, e a opção
// members.gateway_alert (quem recebe o aviso). Isolamento: ninguém de fora mexe na opção de outra empresa, e o navegador não escreve em gateway_instances.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const inst = async (c: Company) => (await db.query("select status, down_since, down_alert_at from gateway_instances where client_id = $1", [c.id])).rows[0];
const setStatus = (c: Company, s: string) => db.query("update gateway_instances set status = $2 where client_id = $1", [c.id, s]);
const flag = async (c: Company, user: string) => (await db.query("select gateway_alert from members where client_id = $1 and user_id = $2", [c.id, user])).rows[0]?.gateway_alert;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "WA");
  B = await company(db, "WB");
}, 90000);
afterAll(async () => db?.close());

describe("F47: desde quando caiu", () => {
  it("número que nunca conectou não ganha down_since", async () => {
    await setStatus(A, "aguardando_qr");
    await setStatus(A, "desconectado");
    expect((await inst(A)).down_since).toBeNull();
  });
  it("conectado -> caído marca; aguardando_qr não zera; reconectar limpa tudo", async () => {
    await setStatus(A, "conectado");
    await setStatus(A, "desconectado");
    const first = (await inst(A)).down_since;
    expect(first).not.toBeNull();
    await db.query("update gateway_instances set down_alert_at = now() where client_id = $1", [A.id]);
    await setStatus(A, "aguardando_qr");
    const mid = await inst(A);
    expect(String(mid.down_since)).toBe(String(first));
    expect(mid.down_alert_at).not.toBeNull();
    await setStatus(A, "conectado");
    const back = await inst(A);
    expect(back.down_since).toBeNull();
    expect(back.down_alert_at).toBeNull();
  });
  it("marcar como avisado com a conexão no ar não é desfeito (desconectar de propósito)", async () => {
    await db.query("update gateway_instances set down_alert_at = now() where client_id = $1", [A.id]);
    await setStatus(A, "desconectado");
    const r = await inst(A);
    expect(r.down_since).not.toBeNull();
    expect(r.down_alert_at).not.toBeNull();
    await setStatus(A, "conectado");
  });
  it("o navegador não escreve em gateway_instances", async () => {
    await rejects(db.as({ user: A.owner }, "update gateway_instances set down_alert_at = null where client_id = $1", [A.id]));
  });
});

describe("F47: opção de quem recebe o aviso", () => {
  it("começa desmarcada para quem entra depois da migração", async () => {
    expect(await flag(A, A.owner)).toBe(false);
    expect(await flag(A, A.reception)).toBe(false);
  });
  it("o dono (permissão equipe) marca para alguém da própria empresa", async () => {
    const r = await db.as({ user: A.owner }, "update members set gateway_alert = true where client_id = $1 and user_id = $2", [A.id, A.reception]);
    expect(r.rowCount).toBe(1);
  });
  it("quem não tem a permissão equipe não muda a opção", async () => {
    const r = await db.as({ user: A.reception }, "update members set gateway_alert = true where client_id = $1 and user_id = $2", [A.id, A.owner]);
    expect(r.rowCount).toBe(0);
  });
  it("dono da empresa A não mexe na opção de ninguém da empresa B", async () => {
    const r = await db.as({ user: A.owner }, "update members set gateway_alert = true where client_id = $1", [B.id]);
    expect(r.rowCount).toBe(0);
    expect(await flag(B, B.owner)).toBe(false);
  });
});
