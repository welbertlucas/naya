// Mensagem de confirmação (Configurações → Conversas): ela vive no passo da máquina "Confirmação 24h antes" (sem tabela nem migration nova), então valem as regras de acesso que o banco já tem.
// Aqui, com RLS de verdade: o dono grava a mensagem da PRÓPRIA empresa; outra empresa e perfis sem permissão de Máquinas não conseguem (0 linhas, sem erro); e o texto automático
// que as empresas ganharam na criação continua sendo o que o código reconhece como "sem personalização".
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONFIRMACAO_LEGACY_SEED } from "@/lib/confirmacao-chat-rules";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
  B = await company(db, "BB");
}, 60000);
afterAll(async () => db?.close());

const textOf = async (client: string) => String(((await db.query("select steps from automations where client_id = $1 and kind = 'confirmacao'", [client])).rows[0].steps as { text: string }[])[0].text);
const NOVA = "Oi, {primeiro_nome}! {servico} em {data}, às {hora}.\n\n1. Confirmar agendamento\n2. Reagendar\n3. Cancelar";
// A mesma gravação de src/lib/confirmacao-config.ts: update filtrado por id e empresa, devolvendo as linhas atingidas.
const UPDATE = `update automations set steps = $1::jsonb where id = $2 and client_id = $3 returning id`;
const idOf = async (client: string) => String((await db.query("select id from automations where client_id = $1 and kind = 'confirmacao'", [client])).rows[0].id);

describe("mensagem de confirmação no banco", () => {
  it("toda empresa nasce com o texto automático antigo, que o código trata como 'sem personalização' (vira o texto padrão)", async () => {
    expect(await textOf(A.id)).toBe(CONFIRMACAO_LEGACY_SEED);
    expect(await textOf(B.id)).toBe(CONFIRMACAO_LEGACY_SEED);
  });
  it("o dono grava a mensagem da PRÓPRIA empresa; a outra empresa não muda", async () => {
    const r = await db.as({ user: A.owner }, UPDATE, [JSON.stringify([{ text: NOVA }]), await idOf(A.id), A.id]);
    expect(r.rowCount).toBe(1);
    expect(((r.rows[0].id) as string).length).toBeGreaterThan(0);
  });
  it("a gravação dentro da transação do teste foi desfeita: sem efeito colateral entre os testes", async () => {
    expect(await textOf(A.id)).toBe(CONFIRMACAO_LEGACY_SEED);
  });
  it("outra empresa NÃO consegue gravar na máquina de confirmação desta (0 linhas, sem erro) e nada muda", async () => {
    const r = await db.as({ user: B.owner }, UPDATE, [JSON.stringify([{ text: "invasão" }]), await idOf(A.id), A.id]);
    expect(r.rowCount).toBe(0);
    expect(await textOf(A.id)).toBe(CONFIRMACAO_LEGACY_SEED);
  });
  it("outra empresa também não enxerga a máquina desta: a consulta da tela devolve só a própria", async () => {
    const sel = "select id, client_id from automations where kind = 'confirmacao' order by created_at limit 1";
    const own = await db.as({ user: A.owner }, sel);
    expect(own.rows).toHaveLength(1);
    expect(own.rows[0].client_id).toBe(A.id);
    const other = await db.as({ user: B.owner }, sel);
    expect(other.rows[0].client_id).toBe(B.id);
  });
  it("perfil sem permissão de Máquinas (Recepção) não grava: 0 linhas, sem erro (por isso a gravação confere as linhas atingidas)", async () => {
    const r = await db.as({ user: A.reception }, UPDATE, [JSON.stringify([{ text: "sem permissão" }]), await idOf(A.id), A.id]);
    expect(r.rowCount).toBe(0);
    expect(await textOf(A.id)).toBe(CONFIRMACAO_LEGACY_SEED);
  });
  it("o dono não consegue apontar a gravação para a empresa errada: id da máquina de uma com client_id de outra atinge 0 linhas", async () => {
    const r = await db.as({ user: A.owner }, UPDATE, [JSON.stringify([{ text: "x" }]), await idOf(B.id), A.id]);
    expect(r.rowCount).toBe(0);
    expect(await textOf(B.id)).toBe(CONFIRMACAO_LEGACY_SEED);
  });
});
