// M3-0 e D2 (plano: docs/PLANO_M3_D2_LEITURA_AGENDA.md): o que as 14 funções invoker de leitura e a view contact_crm devolvem de DADOS DA AGENDA, por identidade e por
// estado do módulo. Nasceu como caracterização do retrato antigo (S1 e S2 iguais, sem consultar o módulo); com o D2 (visão porteiro) passou a travar o contrato do F57.
//
// Como se mede: cada função tem um "sinal de Agenda", um número que só é positivo se a função enxergou agendamentos (por exemplo, o campo booked do resumo do painel).
// "lê" = sinal positivo; "—" = zero, vazio ou erro. A empresa de teste ganha 3 agendamentos extras (compareceu, faltou e um marcado para amanhã) para que todos os sinais existam.
//
// Estados: S1 = Agenda ativa; S2 = enforcement on com a Agenda desligada.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROFILE_PRESETS } from "@/lib/profiles";
import { openDb, type TestDb } from "./db";
import { company, type Company, staffUser } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const U: Record<string, string> = {};

const IDENTIDADES = ["dono", "gerente", "atendente", "recepção", "profissional", "marketing", "sem permissões", "equipe Naya", "dono de outra empresa", "visitante"] as const;
type Identidade = (typeof IDENTIDADES)[number];
const MEMBROS: Identidade[] = ["dono", "gerente", "atendente", "recepção", "profissional", "marketing", "sem permissões", "equipe Naya"];
type Cel = "lê" | "—";

const preset = (nome: string) => PROFILE_PRESETS.find((p) => p.name === nome)?.perms ?? [];
const entrar = async (nome: string, perms: string[]) => {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome.replace(/\W/g, "")}-${id.slice(0, 6)}@teste.naya`]);
  const role = (await db.query("insert into roles (client_id, name, perms, is_owner) values ($1, $2, $3, false) returning id", [A.id, `M30 ${nome} ${id.slice(0, 6)}`, perms])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [A.id, id, role, nome]);
  return id;
};

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "MA");
  B = await company(db, "MB");
  const ins = (status: string, ini: string, fim: string) =>
    db.query("insert into appointments (client_id, contact_id, offering_id, professional_id, starts_at, ends_at, status) values ($1,$2,$3,$4, now() + $5::interval, now() + $6::interval, $7)",
      [A.id, A.ids.contact, A.ids.offering, A.ids.professional, ini, fim, status]);
  await ins("compareceu", "-3 days", "-3 days +1 hour");
  await ins("faltou", "-1 day", "-1 day +1 hour");
  await ins("marcado", "1 day", "1 day 1 hour");
  // Um contato que compareceu e nunca comprou: só ele separa o "ativo por visita" (Agenda) do "ativo por compra" (vendas) em report_customers.
  const so = (await db.query("insert into contacts (client_id, name, source) values ($1, 'Só visitou', 'organico') returning id", [A.id])).rows[0].id;
  await db.query("insert into appointments (client_id, contact_id, offering_id, professional_id, starts_at, ends_at, status) values ($1,$2,$3,$4, now() - interval '2 days', now() - interval '2 days' + interval '1 hour', 'compareceu')",
    [A.id, so, A.ids.offering, A.ids.professional]);
  U["dono"] = A.owner;
  U["recepção"] = A.reception;
  U["gerente"] = await entrar("Gerente", preset("Gerente"));
  U["atendente"] = await entrar("Atendente", preset("Atendente"));
  U["profissional"] = await entrar("Profissional", preset("Profissional"));
  U["marketing"] = await entrar("Marketing", preset("Marketing"));
  U["sem permissões"] = await entrar("Sem permissões", []);
  U["equipe Naya"] = await staffUser(db);
  U["dono de outra empresa"] = B.owner;
}, 90000);
afterAll(async () => db?.close());

const estado = async (s: "S1" | "S2") => {
  await db.query("update clients set module_enforcement = $2 where id = $1", [A.id, s === "S1" ? "off" : "on"]);
  await db.query("update client_modules set status = $2 where client_id = $1 and module_key = 'agenda'", [A.id, s === "S1" ? "enabled" : "disabled"]);
};

const JANELA = "now() - interval '30 days', now() + interval '30 days'";
const soma = (rows: Record<string, unknown>[], campo: string) => rows.reduce((t, r) => t + Number(r[campo] ?? 0), 0);
const obj = (rows: Record<string, unknown>[], campo = "r") => (rows[0]?.[campo] ?? {}) as Record<string, unknown>;

// As 15 leituras de fatos e agregados (todas invoker; contact_crm é view invoker). Cada uma devolve o "sinal de Agenda".
type Leitura = { nome: string; sql: string; params: "empresa" | "nenhum"; sinal: (rows: Record<string, unknown>[]) => number };
const leituras = (): Leitura[] => [
  { nome: "ads_return", sql: `select * from public.ads_return($1, ${JANELA})`, params: "empresa", sinal: (r) => soma(r, "booked") },
  { nome: "alerts", sql: "select public.alerts($1) as r", params: "empresa", sinal: (r) => Number(obj(r).unconfirmed_tomorrow ?? 0) },
  { nome: "booking_demand", sql: `select * from public.booking_demand($1, ${JANELA})`, params: "empresa", sinal: (r) => soma(r, "bookings") },
  { nome: "contact_journey", sql: `select public.contact_journey('${A.ids.contact}') as r`, params: "nenhum",
    sinal: (r) => ((r[0]?.r ?? []) as { step: string }[]).filter((p) => p.step === "Compareceu" || p.step === "Agendou").length },
  { nome: "contact_summary", sql: `select public.contact_summary('${A.ids.contact}') as r`, params: "nenhum", sinal: (r) => Number(obj(r).visits ?? 0) + Number(obj(r).no_shows ?? 0) },
  { nome: "panel_summary", sql: `select public.panel_summary($1, ${JANELA}) as r`, params: "empresa", sinal: (r) => Number(obj(r).booked ?? 0) },
  { nome: "report_series", sql: `select * from public.report_series($1, ${JANELA}, 'day')`, params: "empresa", sinal: (r) => soma(r, "booked") },
  { nome: "report_customers", sql: `select public.report_customers($1, ${JANELA}) as r`, params: "empresa", sinal: (r) => (Number(obj(r).active ?? 0) >= 2 ? 1 : 0) }, // 2 = comprador + quem só visitou; sem a Agenda sobra só o comprador
  { nome: "report_offerings", sql: `select * from public.report_offerings($1, ${JANELA})`, params: "empresa", sinal: (r) => soma(r, "total") },
  { nome: "report_professionals", sql: `select * from public.report_professionals($1, ${JANELA})`, params: "empresa", sinal: (r) => soma(r, "total") },
  { nome: "report_top_customers", sql: `select * from public.report_top_customers($1, ${JANELA}, 5)`, params: "empresa", sinal: (r) => soma(r, "visits") },
  { nome: "report_top_visitors", sql: `select * from public.report_top_visitors($1, ${JANELA}, 5)`, params: "empresa", sinal: (r) => r.length },
  { nome: "service_dashboard", sql: `select public.service_dashboard($1, ${JANELA}) as r`, params: "empresa", sinal: (r) => Number(obj(r).booked_ai ?? 0) + Number(obj(r).booked_team ?? 0) },
  { nome: "talk_today", sql: "select * from public.talk_today($1, now())", params: "empresa", sinal: (r) => r.length },
  { nome: "contact_crm", sql: "select next_appointment_at, days_since_attendance from public.contact_crm where client_id = $1", params: "empresa",
    sinal: (r) => r.filter((x) => x.next_appointment_at !== null || x.days_since_attendance !== null).length },
];
const NOMES = (): string[] => leituras().map((l) => l.nome);

async function medir(quem: Identidade): Promise<Record<string, Cel>> {
  const who = quem === "visitante" ? ("anon" as const) : { user: U[quem] };
  const out: Record<string, Cel> = {};
  for (const l of leituras()) {
    try {
      const rows = (await db.as(who, l.sql, l.params === "empresa" ? [A.id] : [])).rows as Record<string, unknown>[];
      out[l.nome] = l.sinal(rows) > 0 ? "lê" : "—";
    } catch { out[l.nome] = "—"; }
  }
  return out;
}

// ----- O contrato (docs/CONTRATO_LEITURA_F57.md), cumprido pelo D2 (migração 20261214000012) -----
// S1 (Agenda ativa): fatos e agregados para quem tem agenda, radar, clientes, campanhas ou relatórios (todos os perfis de teste menos o sem permissões) e para a equipe Naya.
// S2 (on com a Agenda desligada): neutro para todo membro; a equipe Naya segue lendo (suporte).
const ESPERADO = (s: "S1" | "S2", quem: Identidade): Record<string, Cel> => {
  const le = s === "S1" ? MEMBROS.includes(quem) && quem !== "sem permissões" : quem === "equipe Naya";
  return Object.fromEntries(NOMES().map((n) => [n, le ? "lê" : "—"]));
};

describe("D2 aplicado: cada identidade lê exatamente o que o contrato manda, função por função", () => {
  for (const s of ["S1", "S2"] as const) {
    it(`${s}: ${s === "S1" ? "Agenda ativa (só o perfil sem permissões fica sem fatos)" : "Agenda desligada em on (todo membro vê neutro; a equipe Naya segue lendo)"}`, async () => {
      await estado(s);
      const medido: Record<string, Record<string, Cel>> = {};
      for (const i of IDENTIDADES) medido[i] = await medir(i);
      expect(medido).toEqual(Object.fromEntries(IDENTIDADES.map((i) => [i, ESPERADO(s, i)])));
    });
  }
});

describe("casos que o plano do D2 precisa tratar à parte", () => {
  it("free_professionals é DISPONIBILIDADE, não fato: com a Agenda visível a janela do agendamento de amanhã aparece ocupada (lista vazia)", async () => {
    for (const s of ["S1", "S2"] as const) {
      await estado(s);
      const r = await db.as({ user: A.owner }, "select * from public.free_professionals($1, now() + interval '1 day 10 minutes', now() + interval '1 day 30 minutes')", [A.id]);
      expect(r.rows, s).toHaveLength(0); // ocupada hoje em S1 e em S2
    }
    // Com o D2, a lista vazia em S2 vem da guarda própria (sem agenda ou módulo desligado), não de 'zero agendamentos' (que faria o profissional parecer livre).
  });
  it("staff_overview (painel da equipe Naya) só devolve a empresa para a equipe; o dono de empresa recebe zero empresas", async () => {
    await estado("S1");
    const q = `select public.staff_overview(${JANELA}) as r`;
    const equipe = (await db.as({ user: U["equipe Naya"] }, q)).rows[0].r as { clients: unknown[]; totals: { booked: number } };
    expect(equipe.clients.length).toBeGreaterThan(0);
    expect(Number(equipe.totals.booked)).toBeGreaterThan(0);
    const dono = (await db.as({ user: A.owner }, q)).rows[0].r as { clients: unknown[]; totals: { booked: number } };
    expect(dono.clients).toEqual([]);
    expect(Number(dono.totals.booked)).toBe(0);
  });
  it("isolamento: dono de outra empresa e visitante não leem nada da Agenda da A, em nenhum estado", async () => {
    for (const s of ["S1", "S2"] as const) {
      await estado(s);
      for (const i of ["dono de outra empresa", "visitante"] as const) expect(Object.values(await medir(i)).every((c) => c === "—"), `${s} ${i}`).toBe(true);
    }
  });
});
