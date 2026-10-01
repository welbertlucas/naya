// Tela /automacoes: a camada de banco que a UI depende (RLS + a nova constraint "falta_deteccao sempre ativa").
// As actions em si (toggleAutomation/saveAutomationText) usam o client de sessão (@/lib/supabase/server, com
// cookies) — mesmo motivo pelo qual nenhuma action do painel é testada diretamente neste projeto; o que se testa
// é exatamente a autorização de banco de que elas dependem (has_perm/RLS), igual tests/integration/travas.test.ts.
//
// Importante: db.as() SEMPRE desfaz a transação no final (é pra testar "isto é permitido?", não pra persistir) —
// por isso todo UPDATE testado via db.as() usa "returning" e confere o resultado DENTRO da mesma chamada, nunca
// com uma consulta separada depois (que veria o estado de antes, já revertido).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let manager: string; // membro da empresa A com o perfil "Gerente" (tem 'automacoes', não é dono)

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
  B = await company(db, "BB");
  manager = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, 'gerente@teste.naya')", [manager]);
  const roleId = (await db.query("select id from roles where client_id = $1 and name = 'Gerente'", [A.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Gerente')", [A.id, manager, roleId]);
}, 60000);
afterAll(async () => db?.close());

const kindId = async (client: string, kind: string) => (await db.query("select id from automations where client_id = $1 and kind = $2", [client, kind])).rows[0].id as string;

describe("Permissão 'automacoes' e isolamento entre empresas", () => {
  it("Recepção (sem a permissão 'automacoes') não consegue ativar nenhuma automação", async () => {
    const id = await kindId(A.id, "lembrete");
    const r = await db.as({ user: A.reception }, "update automations set active = true where id = $1 returning id", [id]);
    expect(r.rows).toHaveLength(0); // RLS filtra a linha: 0 atualizadas, sem erro
  });

  it("Gerente (com a permissão 'automacoes', sem ser dono) consegue ativar/editar normalmente", async () => {
    const id = await kindId(A.id, "lembrete");
    const r = await db.as({ user: manager }, "update automations set active = true where id = $1 returning active", [id]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].active).toBe(true);
  });

  it("ninguém da empresa B consegue ativar/editar automação da empresa A", async () => {
    const id = await kindId(A.id, "confirmacao");
    const r = await db.as({ user: B.owner }, "update automations set active = true where id = $1 returning id", [id]);
    expect(r.rows).toHaveLength(0);
  });

  it("não é possível mover uma automação pra outra empresa que o usuário não administra (client_id)", async () => {
    const id = await kindId(A.id, "encerramento");
    // with check: o novo client_id (B) precisa passar has_perm também — o gerente só administra A, então o
    // próprio Postgres recusa a linha nova ("new row violates row-level security policy"), não é um 0-linhas-afetadas.
    let error = "";
    try {
      await db.as({ user: manager }, "update automations set client_id = $1 where id = $2", [B.id, id]);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/row-level security/i);
    const row = (await db.query("select client_id from automations where id = $1", [id])).rows[0];
    expect(row.client_id).toBe(A.id); // nada mudou de verdade
  });
});

describe("Ativar/desativar e editar mensagem das 4 automações configuráveis (dono, sessão real via db.as)", () => {
  for (const kind of ["lembrete", "confirmacao", "encerramento", "nps"]) {
    it(`${kind}: ativa, desativa e edita a mensagem normalmente`, async () => {
      const id = await kindId(B.id, kind);
      const liga = await db.as({ user: B.owner }, "update automations set active = true where id = $1 returning active", [id]);
      expect(liga.rows[0].active).toBe(true);
      const desliga = await db.as({ user: B.owner }, "update automations set active = false where id = $1 returning active", [id]);
      expect(desliga.rows[0].active).toBe(false);
      const novoTexto = `Texto novo de teste para ${kind}${kind === "nps" ? " {link}" : ""}`;
      const salva = await db.as(
        { user: B.owner },
        "update automations set steps = $1 where id = $2 returning steps",
        [JSON.stringify([{ text: novoTexto }]), id],
      );
      expect((salva.rows[0].steps as { text: string }[])[0].text).toBe(novoTexto);
    });
  }
});

describe("falta_deteccao: não pode ser desativada nem ter kind/managed alterados — última camada no banco", () => {
  it("proteção de banco: active=false é recusado mesmo direto, sem sessão (persiste de verdade — não é db.as)", async () => {
    const id = await kindId(A.id, "falta_deteccao");
    let error = "";
    try {
      await db.query("update automations set active = false where id = $1", [id]);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/automations_falta_deteccao_sempre_ativa|check constraint/i);
    expect((await db.query("select active from automations where id = $1", [id])).rows[0].active).toBe(true);
  });

  it("Gerente (com 'automacoes') também não consegue desativar falta_deteccao pela sessão: a constraint barra dentro da própria transação", async () => {
    const id = await kindId(A.id, "falta_deteccao");
    let error = "";
    try {
      await db.as({ user: manager }, "update automations set active = false where id = $1", [id]);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/automations_falta_deteccao_sempre_ativa|check constraint/i);
  });

  it("desativar uma automação QUE NÃO é falta_deteccao nunca é bloqueado pela constraint nova", async () => {
    const id = await kindId(B.id, "lembrete");
    await db.query("update automations set active = false where id = $1", [id]);
    expect((await db.query("select active from automations where id = $1", [id])).rows[0].active).toBe(false);
  });

  it("kind/managed de falta_deteccao continuam protegidos pelo trigger já existente", async () => {
    const id = await kindId(A.id, "falta_deteccao");
    let msgKind = "";
    try { await db.query("update automations set kind = 'lembrete' where id = $1", [id]); } catch (e) { msgKind = (e as Error).message; }
    expect(msgKind).toMatch(/não pode mudar de tipo/);

    let msgManaged = "";
    try { await db.query("update automations set managed = false where id = $1", [id]); } catch (e) { msgManaged = (e as Error).message; }
    expect(msgManaged).toMatch(/não pode mudar de tipo|deixar de ser de sistema/);
  });
});
