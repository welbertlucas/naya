// Funções de métricas: números certos e nada de outra empresa.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, PERMISSION_DENIED, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
const FROM = "2026-09-01 00:00-03";
// Até 25/09: os dados de exemplo das empresas são criados "agora" e ficam fora da conta.
const TO = "2026-09-25 00:00-03";

const one = async (sql: string, params: unknown[]) => (await db.query(sql, params)).rows[0];

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "M");
  B = await company(db, "N");
  const c = A.id;
  // O relatório "fora do horário" usa os horários por dia quando a empresa os tem. Estes números são do horário único
  // (as fixtures gravam um horário de segunda e um feriado só para provar o isolamento entre empresas), então saem aqui.
  await db.query("delete from business_hours where client_id = $1", [c]);
  await db.query("delete from business_exceptions where client_id = $1", [c]);
  // Setembro na empresa A: 3 conversas (1 com transferência e resposta da equipe), 2 anúncios de retorno.
  const contact = async (name: string, created: string, ad?: string) =>
    String((await one("insert into contacts (client_id, name, created_at, ad_id, source, last_message_at, tags) values ($1, $2, $3, $4, $5, $3, $6) returning id", [c, name, created, ad ?? null, ad ? "anuncio" : "organico", ad ? ["interessado"] : []])).id);
  const conv = async (ct: string, at: string, handoff?: string) =>
    String((await one("insert into conversations (client_id, contact_id, channel_id, handoff_at, status, last_message_at) values ($1, $2, $3, $4, $5, $6) returning id", [c, ct, A.ids.channel, handoff ?? null, handoff ? "humano" : "ia", at])).id);
  const msg = (cv: string, at: string, author: string, direction: string) =>
    db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, created_at) values ($1, $2, $3, $4, $5, 'x', $6)", [c, cv, A.ids.channel, direction, author, at]);

  const x = await contact("Xavier", "2026-09-10 10:00-03", A.ids.ad);
  const y = await contact("Yara", "2026-09-12 10:00-03");
  const z = await contact("Zeca", "2026-08-20 10:00-03");
  const cx = await conv(x, "2026-09-10 10:05-03");
  await msg(cx, "2026-09-10 10:00-03", "contato", "in");
  await msg(cx, "2026-09-10 10:01-03", "ia", "out");
  const cy = await conv(y, "2026-09-12 10:05-03", "2026-09-12 10:02-03");
  await msg(cy, "2026-09-12 10:00-03", "contato", "in");
  await msg(cy, "2026-09-12 10:03-03", "equipe", "out");
  await msg(cy, "2026-09-12 10:05-03", "contato", "in"); // espera resposta da equipe
  const cz = await conv(z, "2026-09-20 10:00-03");
  await msg(cz, "2026-09-20 10:00-03", "contato", "in");

  const appt = (ct: string, start: string, status: string, created: string) =>
    db.query("insert into appointments (client_id, contact_id, starts_at, ends_at, status, created_at) values ($1, $2, $3, $3::timestamptz + interval '1h', $4, $5)", [c, ct, start, status, created]);
  await appt(x, "2026-09-15 10:00-03", "compareceu", "2026-09-10 10:02-03");
  await appt(y, "2026-09-16 10:00-03", "faltou", "2026-09-12 10:04-03");
  await appt(z, "2026-09-17 10:00-03", "cancelado", "2026-09-13 10:00-03");
  await db.query("insert into sales (client_id, contact_id, ad_id, amount, sold_at) values ($1, $2, $3, 300, '2026-09-15 11:00-03'), ($1, $4, null, 100, '2026-09-18 11:00-03')", [c, x, A.ids.ad, z]);
  await db.query("insert into nps_responses (client_id, contact_id, score, created_at, channel, professional_id, review_requested_at, review_clicked_at) values ($1, $2, 10, '2026-09-15 12:00-03', 'whatsapp', $5, now(), now()), ($1, $3, 9, '2026-09-15 12:00-03', 'whatsapp', $5, now(), null), ($1, $4, 3, '2026-09-19 12:00-03', 'site', null, null, null)", [c, x, y, z, A.ids.professional]);
  const nps = String((await one("insert into automations (client_id, kind, name) values ($1, 'nps', 'Pesquisa') returning id", [c])).id);
  for (const ct of [x, y, z]) await db.query("insert into automation_runs (client_id, automation_id, contact_id, due_at, status, sent_at) values ($1, $2, $3, '2026-09-15 11:00-03', 'enviado', '2026-09-15 11:00-03')", [c, nps, ct]);
  await db.query("insert into automation_runs (client_id, automation_id, contact_id, step, due_at, status, sent_at) values ($1, $2, $3, 1, '2026-09-16 11:00-03', 'enviado', '2026-09-16 11:00-03')", [c, nps, x]);
}, 60000);
afterAll(async () => db?.close());

describe("Métricas do painel", () => {
  it("resumo de setembro com as definições do docs/METRICAS.md", async () => {
    const s = (await db.as({ user: A.owner }, "select public.panel_summary($1, $2, $3) as s", [A.id, FROM, TO])).rows[0].s as Record<string, unknown>;
    expect(s).toMatchObject({
      conversations: 3, ai_only: 1, no_reply: 1, handoffs: 1, new_contacts: 2, // Zeca ficou sem resposta: não conta como resolvida pela IA (20261214000037)
      booked: 2, attended: 1, no_show: 1, canceled: 1, sales: 2, nps: 33, nps_responses: 3,
    });
    expect(Number(s.revenue)).toBe(400);
    expect(Number(s.ticket)).toBe(200);
    expect(Number(s.attendance_rate)).toBe(0.5);
    expect(Number(s.ai_only_rate)).toBe(0.3333);
    expect(s.by_channel).toEqual([{ channel: "simulado", conversations: 3 }]);
  });

  it("compara com o período anterior do mesmo tamanho", async () => {
    const r = (await db.as({ user: A.owner }, "select public.panel_compare($1, $2, $3) as r", [A.id, FROM, TO])).rows[0].r as { current: { new_contacts: number }; previous: { new_contacts: number } };
    expect(r.current.new_contacts).toBe(2);
    expect(r.previous.new_contacts).toBe(1); // Zeca, em agosto
  });

  it("retorno por anúncio", async () => {
    const r = (await db.as({ user: A.owner }, "select * from public.ads_return($1, $2, $3)", [A.id, FROM, TO])).rows[0];
    expect([r.name, Number(r.contacts), Number(r.booked), Number(r.sales), Number(r.revenue)]).toEqual(["Promo Setembro", 1, 1, 1, 300]);
  });

  it("quem espera resposta da equipe", async () => {
    const r = (await db.as({ user: A.owner }, "select contact_name from public.waiting_reply($1)", [A.id])).rows;
    expect(r.map((x) => x.contact_name)).toEqual(["Yara"]);
  });

  it("com quem falar hoje: nota baixa, falta e quem não agendou", async () => {
    const r = (await db.as({ user: A.owner }, "select contact_name, reason from public.talk_today($1, '2026-09-20 12:00-03') order by priority", [A.id])).rows;
    expect(r).toEqual([{ contact_name: "Zeca", reason: "insatisfeito" }, { contact_name: "Yara", reason: "faltou" }]);
  });

  it("nota de maturidade do Cérebro e próximos passos", async () => {
    const m = (await db.as({ user: A.owner }, "select public.brain_maturity($1) as m", [A.id])).rows[0].m as { score: number; next_steps: string[] };
    // mesmo cálculo do Motriz: horário respondido (peso 2 de 30 → 4,7 de 70) + serviços (5) + profissionais (5) = 15
    expect(m.score).toBe(15);
    expect(m.next_steps[0]).toBe("O que a IA nunca deve fazer ou dizer");
    expect(m.next_steps.length).toBe(4);
  });

  it("relatório de satisfação: NPS, taxa de resposta, por profissional e Google", async () => {
    const r = (await db.as({ user: A.owner }, "select public.nps_report($1, $2, $3) as r", [A.id, FROM, TO])).rows[0].r as Record<string, unknown>;
    expect(r).toMatchObject({ responses: 3, nps: 33, promoters: 2, passives: 0, detractors: 1, sent: 4, unanswered_detractors: 1, google: { eligible: 2, asked: 2, clicked: 1 } });
    expect(Number(r.response_rate)).toBe(0.75);
    expect([Number(r.promoters_rate), Number(r.detractors_rate)]).toEqual([0.6667, 0.3333]);
    expect(r.by_professional).toEqual([{ label: "Ana", n: 2, avg: 9.5, nps: 100 }]);
    expect(r.trend).toEqual([{ m: "2026-09", n: 3, nps: 33 }]);
    expect((r.by_channel as { label: string }[]).map((c) => c.label)).toEqual(["whatsapp", "site"]);
    const other = (await db.as({ user: B.owner }, "select public.nps_report($1, $2, $3) as r", [A.id, FROM, TO])).rows[0].r as Record<string, unknown>;
    expect([other.responses, other.sent, other.nps]).toEqual([0, 0, null]);
  });

  it("relatórios: série por mês, canais, profissionais, serviços e clientes", async () => {
    const as = (sql: string, extra: unknown[] = []) => db.as({ user: A.owner }, sql, [A.id, FROM, TO, ...extra]).then((r) => r.rows);
    const series = await as("select bucket, conversations, new_contacts, booked, attended, sales, revenue from public.report_series($1, $2, $3, 'month')");
    expect(series.map((r) => [r.bucket, Number(r.conversations), Number(r.new_contacts), Number(r.booked), Number(r.attended), Number(r.sales), Number(r.revenue)]))
      .toEqual([["2026-09", 3, 2, 2, 1, 2, 400]]);
    const days = await as("select bucket from public.report_series($1, $2, $3)");
    expect(days.length).toBe(24);
    const ch = (await as("select channel, conversations, ai_only, ai_only_rate, handoffs from public.report_channels($1, $2, $3)"))[0];
    expect([ch.channel, Number(ch.conversations), Number(ch.ai_only), Number(ch.ai_only_rate), Number(ch.handoffs)]).toEqual(["simulado", 3, 1, 0.3333, 1]);
    const pros = await as("select name, nps_avg, nps_responses from public.report_professionals($1, $2, $3)");
    expect(pros.map((p) => [p.name, Number(p.nps_avg), Number(p.nps_responses)])).toEqual([["Ana", 9.5, 2]]);
    const cust = (await as("select public.report_customers($1, $2, $3) as r"))[0].r as Record<string, number>;
    expect(cust).toMatchObject({ new: 2, active: 2 });
    const top = await as("select name, revenue from public.report_top_customers($1, $2, $3, $4)", [5]);
    expect(top.map((t) => [t.name, Number(t.revenue)])).toEqual([["Xavier", 300], ["Zeca", 100]]);
    for (const sql of ["select * from public.report_series($1, $2, $3, 'month')", "select * from public.report_channels($1, $2, $3)", "select * from public.report_top_customers($1, $2, $3)"]) {
      const other = (await db.as({ user: B.owner }, sql, [A.id, FROM, TO])).rows;
      expect(other.every((r) => Object.values(r).every((v) => v === null || typeof v === "string" || Number(v) === 0)), sql).toBe(true);
    }
  });

  it("painel de atendimento: IA x equipe, respondidas, tempos e agendamentos", async () => {
    const d = (await db.as({ user: A.owner }, "select public.service_dashboard($1, $2, $3) as d", [A.id, FROM, TO])).rows[0].d as Record<string, unknown>;
    expect(d).toMatchObject({ conversations: 3, answered: 2, by_ai: 2, by_team: 1, handoffs: 1, avg_first_response_s: 120, avg_first_response_ai_s: 60, avg_first_response_team_s: 180, avg_wait_team_s: 60 });
    expect(Number(d.answered_rate)).toBe(0.6667);
    expect(d.by_channel).toEqual([{ channel: "simulado", conversations: 3, answered: 2, by_ai: 2 }]);
    const other = (await db.as({ user: B.owner }, "select public.service_dashboard($1, $2, $3) as d", [A.id, FROM, TO])).rows[0].d as Record<string, unknown>;
    expect(other.conversations).toBe(0);
  });

  it("mapa de calor e mensagens fora do horário", async () => {
    const h = (await db.as({ user: A.owner }, "select dow, hour, inbound, answered_ai, answered_team from public.message_heatmap($1, $2, $3)", [A.id, FROM, TO])).rows.map((r) => [r.dow, r.hour, Number(r.inbound), Number(r.answered_ai), Number(r.answered_team)]);
    expect(h).toEqual([[0, 10, 1, 0, 0], [4, 10, 1, 1, 0], [6, 10, 2, 0, 1]]);
    const off = (await db.as({ user: A.owner }, "select public.after_hours($1, $2, $3) as o", [A.id, FROM, TO])).rows[0].o as Record<string, unknown>;
    expect(off).toMatchObject({ inbound: 1, answered_ai: 0 });
    await db.query("insert into nps_responses (client_id, score) values ($1, 2)", [A.id]); // nota baixa de hoje
    const alerts = (await db.as({ user: A.owner }, "select public.alerts($1) as a", [A.id])).rows[0].a as Record<string, number>;
    expect(alerts.waiting).toBe(1);
    expect(alerts.detractors).toBeGreaterThanOrEqual(1);
  });

  it("números de um cliente no perfil", async () => {
    const x = (await db.query("select id from contacts where client_id = $1 and name = 'Xavier'", [A.id])).rows[0].id;
    const r = (await db.as({ user: A.owner }, "select public.contact_summary($1) as r", [x])).rows[0].r as Record<string, unknown>;
    expect([r.visits, r.no_shows, r.sales, Number(r.revenue), Number(r.ticket), r.last_nps]).toEqual([1, 0, 1, 300, 300, 10]);
    const other = (await db.as({ user: B.owner }, "select public.contact_summary($1) as r", [x])).rows[0].r as Record<string, unknown>;
    expect([other.visits, other.sales, Number(other.revenue), other.last_nps]).toEqual([0, 0, 0, null]);
  });

  it("nenhuma função de métricas mostra números de outra empresa", async () => {
    const s = (await db.as({ user: B.owner }, "select public.panel_summary($1, $2, $3) as s", [A.id, FROM, TO])).rows[0].s as Record<string, unknown>;
    expect([s.conversations, s.sales, s.new_contacts, Number(s.revenue)]).toEqual([0, 0, 0, 0]);
    for (const sql of [
      "select * from public.ads_return($1, '2026-01-01', '2027-01-01')",
      "select * from public.waiting_reply($1)",
      "select * from public.talk_today($1, '2026-09-20 12:00-03')",
    ]) expect((await db.as({ user: B.owner }, sql, [A.id])).rows, sql).toEqual([]);
    const m = (await db.as({ user: B.owner }, "select public.brain_maturity($1) as m", [A.id])).rows[0].m as { score: number };
    expect(m.score).toBe(0);
    // Visitante sem login: o banco recusa a execução da função de acesso (antes devolvia zeros).
    expect(await rejects(db.as("anon", "select public.panel_summary($1, $2, $3) as s", [A.id, FROM, TO]))).toMatch(PERMISSION_DENIED);
  });
});

describe("Perfil do contato", () => {
  it("mostra quem indicou, as indicações feitas e não mostra nada para outra empresa", async () => {
    const mine = (await db.as({ user: A.owner }, "select contact_profile($1) as p", [A.ids.contact])).rows[0].p as { referrals: { name: string; attended: boolean }[]; referral_code: string };
    expect(mine.referrals.map((r) => r.name)).toEqual(["Amiga indicada"]);
    expect(mine.referrals[0].attended).toBe(false);
    expect(mine.referral_code).toBeTruthy();
    const friend = (await db.as({ user: A.owner }, "select contact_profile($1) as p", [A.ids.friend])).rows[0].p as { referred_by: { contact_id: string } };
    expect(friend.referred_by.contact_id).toBe(A.ids.contact);
    const other = (await db.as({ user: B.owner }, "select contact_profile($1) as p", [A.ids.contact])).rows[0].p as { referrals: unknown[]; referral_code: string | null; nps_count: number };
    expect(other.referrals).toEqual([]);
    expect(other.referral_code).toBeNull();
    expect(Number(other.nps_count)).toBe(0);
  });
});

describe("Painel da equipe Naya", () => {
  it("só a equipe Naya vê todas as empresas; dono de empresa não vê nada", async () => {
    const { staffUser } = await import("./fixtures");
    const staff = await staffUser(db);
    const all = (await db.as({ user: staff }, "select staff_overview(now() - interval '30 days', now() + interval '1 day') as o")).rows[0].o as { clients: { id: string }[]; totals: { clients: number } };
    expect(all.clients.map((c) => c.id)).toEqual(expect.arrayContaining([A.id, B.id]));
    const owner = (await db.as({ user: A.owner }, "select staff_overview(now() - interval '30 days', now() + interval '1 day') as o")).rows[0].o as { clients: unknown[]; totals: { clients: number } };
    expect(owner.clients).toEqual([]);
    expect(Number(owner.totals.clients)).toBe(0);
    // Visitante sem login: anon não executa funções do public (migração 20261214000010), então a própria função é recusada (antes devolvia lista vazia).
    expect(await rejects(db.as("anon", "select staff_overview(now() - interval '30 days', now()) as o"))).toMatch(/permission denied for function (staff_overview|is_staff|can_access|has_perm)/);
  });
});

describe("Quem respondeu (ordem das respostas)", () => {
  it("conta só as respostas da própria empresa", async () => {
    await db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, reply_layer) values ($1, $2, $3, 'out', 'ia', 'Pix e cartão.', 'cerebro')", [A.id, A.ids.conversation, A.ids.channel]);
    await db.query("update messages set reply_layer = 'cerebro' where client_id = $1 and author = 'ia'", [A.id]);
    const n = Number((await db.query("select count(*)::int as n from messages where client_id = $1 and author = 'ia' and direction = 'out'", [A.id])).rows[0].n);
    const mine = (await db.as({ user: A.owner }, "select reply_layers($1, now() - interval '3650 days', now() + interval '1 day') as r", [A.id])).rows[0].r as { total: number; cerebro: number };
    expect(n).toBeGreaterThan(0);
    expect(Number(mine.total)).toBe(n);
    expect(Number(mine.cerebro)).toBe(n);
    const other = (await db.as({ user: B.owner }, "select reply_layers($1, now() - interval '3650 days', now() + interval '1 day') as r", [A.id])).rows[0].r as { total: number };
    expect(Number(other.total)).toBe(0);
  });
});

describe("Horário concorrido (agendamento online)", () => {
  it("agrupa agendamentos reais por dia da semana e hora, sem ver de outra empresa", async () => {
    const c = A.id;
    const mk = (start: string) =>
      db.query("insert into appointments (client_id, contact_id, professional_id, starts_at, ends_at, status) values ($1, $2, $3, $4, $4::timestamptz + interval '1h', 'compareceu')", [c, A.ids.contact, A.ids.professional, start]);
    // Vários sábados de manhã às 9h (concorrido) contra um único horário de terça.
    for (const d of ["2026-08-01", "2026-08-08", "2026-08-15", "2026-08-22", "2026-08-29"]) await mk(`${d} 09:00-03`);
    await mk("2026-08-04 10:00-03");
    const rows = (await db.query("select dow, hour, bookings::int as bookings from public.booking_demand($1, '2026-07-01', '2026-09-01') order by dow, hour", [c])).rows;
    expect(rows).toEqual(expect.arrayContaining([{ dow: 6, hour: 9, bookings: 5 }, { dow: 2, hour: 10, bookings: 1 }]));
    const other = (await db.query("select count(*)::int as n from public.booking_demand($1, '2026-07-01', '2026-09-01')", [B.id])).rows[0].n;
    expect(other).toBe(0);
  });
});

describe("Prévia da última mensagem (lista de Conversas)", () => {
  it("pega a mais recente, limpa o *Nome:* da equipe, troca áudio/imagem por texto e ignora avisos do sistema", async () => {
    const c = A.id;
    // Conversa própria deste teste (não a compartilhada com outros testes, para "a mais recente" não pegar mensagem de outro lugar).
    const cv = String((await db.query("insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning id", [c, A.ids.contact, A.ids.channel])).rows[0].id);
    await db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, kind, body, created_at) values " +
      "($1, $2, $3, 'in', 'contato', 'texto', 'Oi, tudo bem?', now() - interval '3 minutes')," +
      "($1, $2, $3, 'out', 'equipe', 'texto', '*Ana:*\nTudo sim, e você?', now() - interval '2 minutes')," +
      "($1, $2, $3, 'out', 'sistema', 'texto', 'Transferido para a equipe.', now() - interval '1 minute')",
      [c, cv, A.ids.channel]);
    const r = (await db.query("select preview, is_out from public.conversation_previews($1)", [[cv]])).rows[0];
    expect(r).toEqual({ preview: "Tudo sim, e você?", is_out: true });
    await db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, kind, body, created_at) values ($1, $2, $3, 'in', 'contato', 'audio', '🎤 Áudio', now())", [c, cv, A.ids.channel]);
    const r2 = (await db.query("select preview, is_out from public.conversation_previews($1)", [[cv]])).rows[0];
    expect(r2).toEqual({ preview: "🎤 Áudio", is_out: false });
    expect((await db.as({ user: B.owner }, "select * from public.conversation_previews($1)", [[cv]])).rows).toEqual([]);
  });
});

describe("Jornada do contato", () => {
  it("junta só os marcos que aconteceram de verdade, em ordem, e nada de outra empresa", async () => {
    const c = A.id;
    const contact = String((await db.query("insert into contacts (client_id, name, created_at) values ($1, 'Marcos da Jornada', '2026-09-01 10:00-03') returning id", [c])).rows[0].id);
    await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at, status, created_at) values ($1, $2, '2026-09-10 14:00-03', '2026-09-10 15:00-03', 'compareceu', '2026-09-05 09:00-03')", [c, contact]);
    await db.query("insert into sales (client_id, contact_id, amount, sold_at) values ($1, $2, 200, '2026-09-10 16:00-03')", [c, contact]);
    const j = (await db.query("select public.contact_journey($1) as j", [contact])).rows[0].j as { step: string; at: string }[];
    expect(j.map((x) => x.step)).toEqual(["Iniciou uma conversa", "Agendou", "Compareceu", "Comprou"]);
    const other = (await db.as({ user: B.owner }, "select public.contact_journey($1) as j", [contact])).rows[0].j as unknown[];
    expect(other).toEqual([]);
  });

  it("contato sem agendamento nem compra mostra só o começo", async () => {
    const j = (await db.query("select public.contact_journey($1) as j", [A.ids.friend])).rows[0].j as { step: string }[];
    expect(j.map((x) => x.step)).toEqual(["Iniciou uma conversa"]);
  });
});

describe("Satisfação por ponto de contato", () => {
  it("pontos de contato separados e profissionais juntos numa linha, só da própria empresa", async () => {
    const mine = (await db.as({ user: A.owner }, "select nps_report($1, now() - interval '30 days', now() + interval '1 day') as r", [A.id])).rows[0].r as {
      by_touchpoint: { label: string; avg: number }[]; professionals: { n: number; items: { label: string; avg: number }[] } | null };
    expect(mine.by_touchpoint.map((t) => t.label)).toEqual(["Recepção"]);
    expect(mine.professionals?.items.map((p) => [p.label, Number(p.avg)])).toEqual([["Ana", 10]]);
    const other = (await db.as({ user: B.owner }, "select nps_report($1, now() - interval '30 days', now() + interval '1 day') as r", [A.id])).rows[0].r as { by_touchpoint: unknown[]; professionals: unknown };
    expect(other.by_touchpoint).toEqual([]);
    expect(other.professionals).toBeNull();
    expect((await db.as({ user: B.owner }, "select count(*)::int as n from nps_invites where client_id = $1", [A.id])).rows[0].n).toBe(0);
  });
});


describe("Visão geral do NPS: pesquisas com pergunta nps entram na conta", () => {
  it("nota geral, enviadas, taxa, ponto de contato e série do período", async () => {
    const c = B.id;
    const survey = (await one("insert into surveys (client_id, name, status) values ($1, 'Mensal', 'ativa') returning id", [c])).id;
    const qNps = (await one("insert into survey_questions (survey_id, client_id, type, text, sort) values ($1, $2, 'nps', 'Recomendaria?', 0) returning id", [survey, c])).id;
    const tp = (await one("insert into nps_touchpoints (client_id, name, kind) values ($1, 'Limpeza da pesquisa', 'ambiente') returning id", [c])).id;
    const qTp = (await one("insert into survey_questions (survey_id, client_id, type, text, sort, touchpoint_id) values ($1, $2, 'nps', 'Limpeza?', 1, $3) returning id", [survey, c, tp])).id;
    const answer = async (at: string, score: number, tpScore: number | null, invited: boolean) => {
      const inv = invited ? (await one("insert into survey_invites (survey_id, client_id, channel, created_at) values ($1, $2, 'whatsapp', $3) returning id", [survey, c, at])).id : null;
      const resp = (await one("insert into survey_responses (survey_id, client_id, invite_id, created_at) values ($1, $2, $3, $4) returning id", [survey, c, inv, at])).id;
      await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [resp, qNps, c, { score }]);
      if (tpScore !== null) await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [resp, qTp, c, { score: tpScore }]);
    };
    await answer("2026-07-10 12:00-03", 10, 8, true);
    await answer("2026-07-11 12:00-03", 3, null, true);
    await answer("2026-07-12 12:00-03", 9, 6, false); // anônima: entra no NPS, não na taxa de resposta
    await one("insert into survey_invites (survey_id, client_id, channel, created_at) values ($1, $2, 'whatsapp', '2026-07-13 12:00-03') returning id", [survey, c]); // sem resposta

    const r = (await db.as({ user: B.owner }, "select nps_report($1, '2026-07-01 00:00-03', '2026-07-31 00:00-03') as r", [c])).rows[0].r as Record<string, unknown>;
    expect(r).toMatchObject({ responses: 3, nps: 33, promoters: 2, detractors: 1, sent: 3, series_unit: "day" });
    expect(Number(r.response_rate)).toBe(0.6667);
    expect(r.by_touchpoint).toEqual([{ label: "Limpeza da pesquisa", n: 2, avg: 7, nps: -50 }]);
    expect((r.series as { m: string }[]).map((s) => s.m)).toEqual(["2026-07-10", "2026-07-11", "2026-07-12"]);
    const longer = (await db.as({ user: B.owner }, "select nps_report($1, '2026-01-01 00:00-03', '2026-09-30 00:00-03') as r", [c])).rows[0].r as Record<string, unknown>;
    expect(longer.series_unit).toBe("month");
    expect(longer.series).toEqual([{ m: "2026-07-01", n: 3, nps: 33 }]);
    const other = (await db.as({ user: A.owner }, "select nps_report($1, '2026-07-01 00:00-03', '2026-07-31 00:00-03') as r", [c])).rows[0].r as Record<string, unknown>;
    expect([other.responses, other.sent]).toEqual([0, 0]);
  });
});
