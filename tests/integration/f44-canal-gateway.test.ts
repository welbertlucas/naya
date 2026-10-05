// F44: o tipo de canal "whatsapp_gateway" (migração 20261205000001): aceito pelo CHECK sem perder canais existentes,
// reversão documentada funciona, kind inválido continua recusado e uma empresa não enxerga o canal de outra.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

const FILE = join(process.cwd(), "supabase", "migrations", "20261205000001_canal_whatsapp_gateway.sql");
const MIGRATION = readFileSync(FILE, "utf8");
// O SQL de reversão está no cabeçalho da migração, em comentário: o teste roda exatamente o que está documentado.
const REVERSAL = MIGRATION.split("\n").filter((l) => /^--\s{3}/.test(l)).map((l) => l.replace(/^--\s{3}/, "")).filter((l) => !l.trim().startsWith("--")).join("\n");
const OLD_KINDS = ["whatsapp", "instagram", "messenger", "site", "telegram", "discord", "google_chat", "clickup", "simulado"];

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "A");
  B = await company(db, "B");
});
afterAll(() => db.close());

// PGlite não aceita vários comandos numa chamada só: tira os comentários e roda um por vez.
const run = async (sql: string) => {
  for (const cmd of sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").split(";").map((c) => c.trim()).filter(Boolean)) await db.query(cmd);
};
const insert = (client: string, kind: string, ext: string) =>
  db.query("insert into channels (client_id, kind, name, external_id) values ($1, $2, 'Canal', $3) returning id", [client, kind, ext]);

describe("canal whatsapp_gateway: migração", () => {
  it("aceita o tipo novo e continua recusando tipo inválido", async () => {
    await insert(A.id, "whatsapp_gateway", `gw-${A.id}`);
    await rejects(insert(A.id, "whatsapp_gatewayx", `gw2-${A.id}`));
    await rejects(insert(A.id, "qualquer", `x-${A.id}`));
  });
  it("o mesmo id externo não se repete no mesmo tipo (restrição única já existente)", async () => {
    await rejects(insert(B.id, "whatsapp_gateway", `gw-${A.id}`));
  });
  it("reaplicar a migração com canais de TODOS os tipos antigos já gravados não perde nenhum", async () => {
    // volta ao CHECK anterior e grava um canal de cada tipo antigo, como numa base com dados
    await db.query("delete from channels where kind = 'whatsapp_gateway'");
    await db.query("alter table public.channels drop constraint channels_kind_check");
    await db.query("alter table public.channels add constraint channels_kind_check check (kind in ('whatsapp','instagram','messenger','site','telegram','discord','google_chat','clickup','simulado'))");
    for (const k of OLD_KINDS) await insert(A.id, k, `antigo-${k}-${A.id}`);
    const antes = Number((await db.query("select count(*)::int as n from channels where external_id like $1", [`antigo-%-${A.id}`])).rows[0].n);
    expect(antes).toBe(OLD_KINDS.length);

    await run(MIGRATION);

    const depois = Number((await db.query("select count(*)::int as n from channels where external_id like $1", [`antigo-%-${A.id}`])).rows[0].n);
    expect(depois).toBe(antes);
    await insert(A.id, "whatsapp_gateway", `gw-novo-${A.id}`);
    await rejects(insert(A.id, "invalido", `inv-${A.id}`));
  });
  it("a reversão documentada na migração remove os canais do tipo novo, volta o CHECK anterior e preserva os demais", async () => {
    expect(REVERSAL).toMatch(/delete from public\.channels where kind = 'whatsapp_gateway'/);
    expect(REVERSAL).toMatch(/add constraint channels_kind_check/);
    await run(REVERSAL);
    expect(Number((await db.query("select count(*)::int as n from channels where kind = 'whatsapp_gateway'")).rows[0].n)).toBe(0);
    expect(Number((await db.query("select count(*)::int as n from channels where external_id like $1", [`antigo-%-${A.id}`])).rows[0].n)).toBe(OLD_KINDS.length);
    await rejects(insert(A.id, "whatsapp_gateway", `gw-depois-${A.id}`));
    await run(MIGRATION); // deixa o banco como as outras suítes esperam
    await insert(A.id, "whatsapp_gateway", `gw-final-${A.id}`);
  });
});

describe("canal whatsapp_gateway: mensagem duplicada", () => {
  it("o mesmo id externo (evolution:<id>) não grava duas vezes no mesmo canal (23505, tratado como 'repetida' pelo núcleo); em outro canal é aceito", async () => {
    const ch1 = String((await insert(A.id, "whatsapp_gateway", `gw-dup1-${A.id}`)).rows[0].id);
    const ch2 = String((await insert(A.id, "whatsapp_gateway", `gw-dup2-${A.id}`)).rows[0].id);
    const conv = async (ch: string) => String((await db.query("insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning id", [A.id, A.ids.contact, ch])).rows[0].id);
    const msg = async (c: string, ch: string, ext: string) =>
      db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, kind, body, external_id) values ($1, $2, $3, 'in', 'contato', 'texto', 'x', $4)", [A.id, c, ch, ext]);
    const [c1, c2] = [await conv(ch1), await conv(ch2)];
    await msg(c1, ch1, "evolution:ID0001");
    expect(await rejects(msg(c1, ch1, "evolution:ID0001"))).toMatch(/duplicate key|unique/i);
    await msg(c2, ch2, "evolution:ID0001");
  });
});

describe("canal whatsapp_gateway: isolamento entre empresas", () => {
  it("a recepção da empresa B não lê nem altera o canal de ensaio da empresa A", async () => {
    const id = String((await insert(A.id, "whatsapp_gateway", `gw-iso-${A.id}`)).rows[0].id);
    expect((await db.as({ user: B.reception }, "select id from channels where id = $1", [id])).rows).toHaveLength(0);
    expect((await db.as({ user: B.owner }, "update channels set active = false where id = $1 returning id", [id])).rows).toHaveLength(0);
    expect((await db.as({ user: B.owner }, "delete from channels where id = $1 returning id", [id])).rows).toHaveLength(0);
    expect((await db.query("select active from channels where id = $1", [id])).rows[0].active).toBe(true);
  });
});
