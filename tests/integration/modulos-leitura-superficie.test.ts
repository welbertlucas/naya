// Superfície de LEITURA da Agenda (avaliação B3, só caracterização; nenhuma política é alterada):
//  * as RPCs de métricas e a view contact_crm são SECURITY INVOKER: valem a RLS de quem chama, sem checagem própria no corpo;
//  * nenhuma delas devolve dados de outra empresa nem diferencia "outra empresa" de "empresa que não existe" (sem oráculo);
//  * visitante (anon) é recusado.
// O que NÃO prova: que a leitura é restrita pelo estado do módulo (não é: ver docs/AVALIACAO_LEITURA_RLS_MODULO.md).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonRows, openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

const FROM = "now() - interval '30 days'";
const TO = "now() + interval '30 days'";

// Cada função recebe o alvo (empresa, ou contato em contact_summary). "positivo": a fixture tem dado para o dono da A ver (controle de que o teste não é vazio).
const FUNCOES: { nome: string; sql: string; positivo: boolean; porContato?: boolean }[] = [
  { nome: "report_series", sql: `select * from public.report_series($1, ${FROM}, ${TO}, 'day')`, positivo: true },
  { nome: "report_customers", sql: `select public.report_customers($1, ${FROM}, ${TO}) as r`, positivo: true },
  { nome: "report_offerings", sql: `select * from public.report_offerings($1, ${FROM}, ${TO})`, positivo: true },
  { nome: "report_professionals", sql: `select * from public.report_professionals($1, ${FROM}, ${TO})`, positivo: true },
  { nome: "report_top_customers", sql: `select * from public.report_top_customers($1, ${FROM}, ${TO}, 10)`, positivo: true },
  { nome: "report_top_visitors", sql: `select * from public.report_top_visitors($1, ${FROM}, ${TO}, 10)`, positivo: false },
  { nome: "service_dashboard", sql: `select public.service_dashboard($1, ${FROM}, ${TO}) as r`, positivo: true },
  { nome: "alerts", sql: `select public.alerts($1) as r`, positivo: false },
  { nome: "panel_compare", sql: `select public.panel_compare($1, ${FROM}, ${TO}) as r`, positivo: true },
  { nome: "free_professionals", sql: `select * from public.free_professionals($1, ${TO}, ${TO} + interval '1 hour')`, positivo: true },
  { nome: "contact_summary", sql: `select public.contact_summary($1) as r`, positivo: true, porContato: true },
];

// Tira o id do alvo da saída, para comparar "empresa de outro" com "empresa que não existe" sem diferença só por causa do eco do id.
const forma = (rows: unknown, alvo: string) => JSON.stringify(rows).split(alvo).join("<alvo>");

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "LA");
  B = await company(db, "LB");
}, 60000);
afterAll(async () => db?.close());

describe("contact_crm", () => {
  it("é uma view com security_invoker: herda a RLS de quem chama (se perdesse a opção, rodaria como dono e atravessaria as empresas)", async () => {
    const r = (await db.query("select reloptions::text as o from pg_class where oid = 'public.contact_crm'::regclass")).rows[0];
    expect(String(r.o)).toContain("security_invoker=true");
  });
  it("o dono da B não vê nenhuma linha da A, e o visitante é recusado", async () => {
    expect(Number((await db.as({ user: B.owner }, "select count(*)::int as n from contact_crm where client_id = $1", [A.id])).rows[0].n)).toBe(0);
    expect(Number((await db.as({ user: A.owner }, "select count(*)::int as n from contact_crm where client_id = $1", [A.id])).rows[0].n)).toBeGreaterThan(0);
    expect(await anonRows(db.as("anon", "select * from contact_crm where client_id = $1", [A.id]))).toEqual([]);
  });
});

describe("RPCs de leitura de dados da Agenda (invoker, só a RLS)", () => {
  it("D2: continuam invoker, leem a Agenda pela visão porteiro (private.agenda_appointments) e não consultam o módulo no corpo; só free_professionals tem guarda própria", async () => {
    const nomes = FUNCOES.map((f) => f.nome);
    const r = (await db.query(
      `select p.proname, p.prosecdef, pg_get_functiondef(p.oid) as def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1)`, [nomes])).rows as { proname: string; prosecdef: boolean; def: string }[];
    expect(r.map((x) => x.proname).sort()).toEqual([...nomes].sort());
    for (const f of r) {
      expect(f.prosecdef, `${f.proname} é invoker`).toBe(false);
      expect(f.def, `${f.proname} não consulta o módulo no corpo`).not.toMatch(/module_allowed|module_state|module_gate/);
      if (f.proname === "free_professionals") continue; // disponibilidade: guarda própria (agenda + módulo), testada em f57-d2-visao-porteiro.test.ts
      expect(f.def, `${f.proname} não checa permissão no corpo`).not.toMatch(/has_perm\(|can_access\(|is_staff\(|can_use_module/);
    }
    for (const f of r) if (/appointments/.test(f.def) || nomes.includes(f.proname)) {
      if (/\bappointments\b/.test(f.def.replace(/private\.agenda_appointments/g, ""))) {
        // só pode aparecer se não for a tabela public.appointments lida direto
        expect(f.def.replace(/private\.agenda_appointments/g, ""), `${f.proname} não lê public.appointments direto`).not.toMatch(/(from|join)\s+(public\.)?appointments\b/i);
      }
    }
  });

  for (const f of FUNCOES) {
    it(`${f.nome}: o dono da B recebe, para a empresa A, exatamente o mesmo que para uma empresa inexistente; o dono da A vê dado ${f.positivo ? "(controle)" : ""}`, async () => {
      const alvoA = f.porContato ? A.ids.contact : A.id;
      const inexistente = randomUUID();
      const deB = (await db.as({ user: B.owner }, f.sql, [alvoA])).rows;
      const nada = (await db.as({ user: B.owner }, f.sql, [inexistente])).rows;
      expect(forma(deB, alvoA)).toBe(forma(nada, inexistente));
      if (f.positivo) {
        const deA = (await db.as({ user: A.owner }, f.sql, [alvoA])).rows;
        expect(forma(deA, alvoA), "o dono da A vê algo diferente de 'nada'").not.toBe(forma(nada, inexistente));
      }
    });
    it(`${f.nome}: o visitante (anon) é recusado`, async () => {
      expect(await anonRows(db.as("anon", f.sql, [f.porContato ? A.ids.contact : A.id]))).toEqual([]);
    });
  }

  it("um membro sem nenhuma permissão da própria empresa também lê (a RLS de leitura é por empresa, não por permissão: relação com o F57)", async () => {
    const noPerm = randomUUID();
    await db.query("insert into auth.users (id, email) values ($1, $2)", [noPerm, `sem-perm-${noPerm.slice(0, 8)}@teste.naya`]);
    const role = (await db.query("insert into roles (client_id, name, perms) values ($1, 'Sem permissões', '{}') returning id", [A.id])).rows[0].id;
    await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Sem permissões')", [A.id, noPerm, role]);
    const nada = (await db.as({ user: noPerm }, "select public.panel_compare($1, now() - interval '30 days', now() + interval '30 days') as r", [randomUUID()])).rows;
    const dela = (await db.as({ user: noPerm }, "select public.panel_compare($1, now() - interval '30 days', now() + interval '30 days') as r", [A.id])).rows;
    expect(JSON.stringify(dela).split(A.id).join("<a>")).not.toBe(JSON.stringify(nada));
  });
});
