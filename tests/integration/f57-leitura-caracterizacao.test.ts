// F57 (contrato de leitura da Agenda): CARACTERIZAÇÃO do que cada identidade lê hoje, em dois estados do módulo, e a distância até o contrato proposto
// (docs/CONTRATO_LEITURA_F57.md). Só testes; nenhuma policy, função ou migration é alterada. Banco de verdade (PGlite ou Supabase local).
//
// Estados: S1 = Agenda ativa (off, Agenda ligada); S2 = on com a Agenda desligada.
// Recursos: A = appointments e appointment_history (linha a linha); B = booking_holds e pending_actions; C = fatos da Agenda por contato (contact_crm);
// D = agregado (panel_summary).
// "lê" = devolve dado; "—" = nada ou erro. Desde o D2 (fatos e agregados) e o M3 (linha a linha) o banco consulta permissão e módulo: o retrato abaixo É o contrato.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROFILE_PRESETS } from "@/lib/profiles";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const U: Record<string, string> = {}; // identidade -> id do usuário

type Cel = "lê" | "—";
type Recurso = "A" | "B" | "C" | "D";
type Linha = Record<Recurso, Cel>;
const IDENTIDADES = ["dono", "gerente", "atendente", "recepção", "profissional", "marketing", "sem permissões", "equipe Naya", "dono de outra empresa", "visitante"] as const;
type Identidade = (typeof IDENTIDADES)[number];

const entrar = async (nome: string, perms: string[], isOwner = false) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const preset = PROFILE_PRESETS.find((p) => p.name.toLowerCase() === nome.toLowerCase());
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, $4) returning id", [A.id, `F57 ${nome}`, preset?.perms ?? perms, isOwner])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "FA");
  B = await company(db, "FB");
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["gerente"] = await entrar("Gerente", []);
  U["atendente"] = await entrar("Atendente", []);
  U["profissional"] = await entrar("Profissional", []);
  U["marketing"] = await entrar("Marketing", []);
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 60000);
afterAll(async () => db?.close());

const estado = async (s: "S1" | "S2") => {
  await db.query("update clients set module_enforcement = $2 where id = $1", [A.id, s === "S1" ? "off" : "on"]);
  await db.query("update client_modules set status = $2 where client_id = $1 and module_key = 'agenda'", [A.id, s === "S1" ? "enabled" : "disabled"]);
};

// Mede o que a identidade lê da empresa A. Erro (visitante: permissão negada) vira "—".
async function medir(quem: Identidade): Promise<Linha> {
  const who = quem === "visitante" ? ("anon" as const) : { user: U[quem] };
  const n = async (sql: string) => {
    try { return Number((await db.as(who, sql, [A.id])).rows[0].n); } catch { return 0; }
  };
  const A1 = await n("select count(*)::int as n from appointments where client_id = $1");
  const A2 = await n("select count(*)::int as n from appointment_history where client_id = $1");
  const B1 = await n("select count(*)::int as n from booking_holds where client_id = $1");
  const B2 = await n("select count(*)::int as n from pending_actions where client_id = $1");
  const C = await n("select count(*)::int as n from contact_crm where client_id = $1 and next_appointment_at is not null");
  const D = await n("select coalesce((public.panel_summary($1, now() - interval '30 days', now() + interval '30 days') ->> 'booked')::int, 0) as n");
  const c = (v: number): Cel => (v > 0 ? "lê" : "—");
  return { A: c(A1 + A2), B: c(B1 + B2), C: c(C), D: c(D) };
}

// ----- O retrato atual (comprovado): S1 e S2 diferem em tudo para os membros (D2 + M3) -----
const MEMBROS_NAO_STAFF: string[] = ["dono", "gerente", "atendente", "recepção", "profissional", "marketing", "sem permissões"];
const LE: Linha = { A: "lê", B: "lê", C: "lê", D: "lê" };
const ATUAL_S1: Record<Identidade, Linha> = {
  dono: LE, gerente: LE, atendente: LE, recepção: LE, profissional: LE,
  marketing: { A: "—", B: "—", C: "lê", D: "lê" },          // sem a permissão agenda: não lê a Agenda linha a linha (M3), mas lê os fatos derivados e agregados (D2)
  "sem permissões": { A: "—", B: "—", C: "—", D: "—" },    // não lê a Agenda (M3) nem contatos (fase 2 do F57), então a view contact_crm vem vazia (C)
  "equipe Naya": LE,
  "dono de outra empresa": { A: "—", B: "—", C: "—", D: "—" },
  visitante: { A: "—", B: "—", C: "—", D: "—" },
};
// D2 e M3: com a Agenda desligada em on, a linha a linha (A, B), os fatos (C) e os agregados (D) viram neutro para todo membro, menos a equipe Naya.
const ATUAL_S2: Record<Identidade, Linha> = Object.fromEntries(IDENTIDADES.map((i) => [i, MEMBROS_NAO_STAFF.includes(i) ? { A: "—", B: "—", C: "—", D: "—" } : ATUAL_S1[i]])) as Record<Identidade, Linha>;
const ATUAL = { S1: ATUAL_S1, S2: ATUAL_S2 };

// ----- O contrato (docs/CONTRATO_LEITURA_F57.md), escrito de forma independente do retrato: os dois precisam coincidir -----
const TEM_AGENDA = ["dono", "gerente", "atendente", "recepção", "profissional"];
const TEM_FATOS = [...TEM_AGENDA, "marketing"]; // agenda, radar, clientes, campanhas ou relatorios
const PROPOSTO: Record<"S1" | "S2", Record<Identidade, Linha>> = {
  S1: Object.fromEntries(IDENTIDADES.map((i) => [i, {
    A: i === "equipe Naya" || TEM_AGENDA.includes(i) ? "lê" : "—",
    B: i === "equipe Naya" || TEM_AGENDA.includes(i) ? "lê" : "—",
    C: i === "equipe Naya" || TEM_FATOS.includes(i) ? "lê" : "—",
    D: i === "equipe Naya" || TEM_FATOS.includes(i) ? "lê" : "—",
  }])) as Record<Identidade, Linha>,
  S2: Object.fromEntries(IDENTIDADES.map((i) => [i, i === "equipe Naya" ? LE : { A: "—", B: "—", C: "—", D: "—" }])) as Record<Identidade, Linha>,
};

describe("o retrato atual: tudo (A a D) segue permissão e módulo desde o D2 e o M3", () => {
  for (const s of ["S1", "S2"] as const) {
    it(`${s}: cada identidade lê exatamente o que o retrato atual diz`, async () => {
      await estado(s);
      const medido = {} as Record<Identidade, Linha>;
      for (const i of IDENTIDADES) medido[i] = await medir(i);
      expect(medido).toEqual(ATUAL[s]);
    });
  }
});

describe("o contrato está cumprido: o retrato atual coincide com o contrato, célula a célula", () => {
  for (const s of ["S1", "S2"] as const) {
    it(`${s}: nenhuma diferença entre o que o banco devolve e o contrato`, () => {
      const out: string[] = [];
      for (const i of IDENTIDADES) for (const r of ["A", "B", "C", "D"] as Recurso[]) if (ATUAL[s][i][r] !== PROPOSTO[s][i][r]) out.push(`${s} ${i} ${r}: ${ATUAL[s][i][r]} → ${PROPOSTO[s][i][r]}`);
      expect(out).toEqual([]);
    });
  }
});

describe("isolamento: nenhuma identidade de outra empresa lê a Agenda da A, em nenhum estado", () => {
  for (const s of ["S1", "S2"] as const) {
    it(`${s}: dono de outra empresa e visitante não leem nada`, async () => {
      await estado(s);
      for (const i of ["dono de outra empresa", "visitante"] as const) expect(await medir(i), `${s} ${i}`).toEqual({ A: "—", B: "—", C: "—", D: "—" });
    });
  }
});
