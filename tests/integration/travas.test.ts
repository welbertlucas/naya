// Travas do banco que protegem o atendimento: horário duplo, mensagem repetida, status que volta, envio repetido.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDaysISO } from "@/lib/csv";
import { openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "T");
}, 60000);
afterAll(async () => db?.close());

describe("Travas do banco", () => {
  it("empresa nova já nasce com perfis, configurações e IA no modo sistema", async () => {
    const roles = (await db.query("select name from roles where client_id = $1 order by name", [A.id])).rows.map((r) => r.name);
    expect(roles).toEqual(["Atendente", "Dono", "Gerente", "Recepção"]);
    const ai = (await db.query("select chat_provider from ai_settings where client_id = $1", [A.id])).rows[0];
    expect(ai.chat_provider).toBe("sistema");
    expect((await db.query("select assistant_name from client_settings where client_id = $1", [A.id])).rows[0].assistant_name).toBe("Naya");
  });

  it("IA: barra “Peça para a Naya” nasce sem IA; plano B só com provedores conhecidos; uso da barra registrado", async () => {
    const ai = (await db.query("select assistant_ai, fallback, provider_models from ai_settings where client_id = $1", [A.id])).rows[0];
    expect(ai.assistant_ai).toBe(false);
    expect(ai.fallback).toEqual([]);
    await rejects(db.query("update ai_settings set fallback = '{outra}' where client_id = $1", [A.id]));
    await db.query("insert into ai_usage (client_id, task, provider, model) values ($1, 'assistant', 'openai', 'gpt-6-luna')", [A.id]);
    await rejects(db.query("insert into ai_usage (client_id, task, provider, model) values ($1, 'outra', 'openai', 'gpt-6-luna')", [A.id]));
  });

  it("nunca dois atendimentos ao mesmo tempo com o mesmo profissional", async () => {
    // Relativo ao horário real do appointment da fixture (hoje é sempre "agora" — nunca uma data fixa, que
    // vira passado sozinha com o tempo e já quebrou um teste de pipeline_stage por causa disso).
    const insShift = (shift: string) =>
      db.query(
        `insert into appointments (client_id, contact_id, professional_id, starts_at, ends_at)
         select $1, $2, $3, starts_at + $4::interval, ends_at + $4::interval from appointments where id = $5`,
        [A.id, A.ids.contact, A.ids.professional, shift, A.ids.appointment],
      );
    await rejects(insShift("30 minutes")); // sobrepõe
    await insShift("1 hour"); // encosta no fim do outro: pode
    await db.query("update appointments set status = 'cancelado' where id = $1", [A.ids.appointment]);
    await insShift("0 minutes"); // horário cancelado fica livre
  });

  it("a mesma mensagem do canal não é gravada duas vezes", async () => {
    await rejects(db.query("insert into messages (client_id, conversation_id, channel_id, direction, author, body, external_id) values ($1, $2, $3, 'in', 'contato', 'Oi!', 'm1')", [A.id, A.ids.conversation, A.ids.channel]));
  });

  it("o status de entrega nunca volta para trás", async () => {
    await db.query("update messages set delivery_status = 'lida' where id = $1", [A.ids.message]);
    await db.query("update messages set delivery_status = 'entregue' where id = $1", [A.ids.message]);
    expect((await db.query("select delivery_status from messages where id = $1", [A.ids.message])).rows[0].delivery_status).toBe("lida");
  });

  it("o mesmo cliente não aparece duas vezes no mesmo canal nem com o mesmo telefone", async () => {
    await rejects(db.query("insert into contact_identities (client_id, contact_id, channel_kind, external_id) values ($1, $2, 'simulado', 'carla')", [A.id, A.ids.contact]));
    await rejects(db.query("insert into contacts (client_id, phone) values ($1, '5511987654321')", [A.id]));
    await rejects(db.query("insert into contacts (client_id, phone) values ($1, '11987654321')", [A.id])); // fora do formato padrão
  });

  it("cada envio de automação é registrado uma vez só", async () => {
    await rejects(db.query("insert into automation_runs (client_id, automation_id, contact_id, appointment_id, due_at) values ($1, $2, $3, $4, now())", [A.id, A.ids.automation, A.ids.contact, A.ids.appointment]));
    await db.query("insert into automation_runs (client_id, automation_id, contact_id, due_at) values ($1, $2, $3, now())", [A.id, A.ids.automation, A.ids.contact]);
    await rejects(db.query("insert into automation_runs (client_id, automation_id, contact_id, due_at) values ($1, $2, $3, now())", [A.id, A.ids.automation, A.ids.contact]));
  });

  it("busca por palavras em português já funciona nos trechos do Cérebro", async () => {
    const r = await db.query("select count(*)::int as n from brain_chunks where client_id = $1 and fts @@ plainto_tsquery('portuguese', 'atendimento sábado')", [A.id]);
    expect(r.rows[0].n).toBe(1);
  });
});

describe("Histórico do Cérebro", () => {
  it("toda mudança feita pelo painel fica registrada com quem mudou, e a busca é atualizada", async () => {
    const r = await db.as({ user: A.owner }, "update brain_items set answer = 'Seg a sex, 8h às 20h' where id = $1 returning id", [A.ids.item]);
    expect(r.rowCount).toBe(1);
    // db.as desfaz no fim; repete como servidor com a mesma pessoa para conferir o registro.
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: A.owner })]);
    await db.query("update brain_items set answer = 'Seg a sex, 8h às 20h' where id = $1", [A.ids.item]);
    await db.query("select set_config('request.jwt.claims', '', false)");
    const h = (await db.query("select action, user_id, before->>'answer' as antes, after->>'answer' as depois from brain_history where item_id = $1 order by id desc limit 1", [A.ids.item])).rows[0];
    expect(h).toEqual({ action: "alterou", user_id: A.owner, antes: "Seg a sáb, 9h às 18h", depois: "Seg a sex, 8h às 20h" });
    const chunk = (await db.query("select content from brain_chunks where item_id = $1", [A.ids.item])).rows;
    expect(chunk).toEqual([{ content: "Horário: Seg a sex, 8h às 20h" }]);
  });

  it("ninguém do painel grava histórico falso", async () => {
    await rejects(db.as({ user: A.owner }, "insert into brain_history (client_id, action) values ($1, 'criou')", [A.id]));
  });
});

describe("Apagar empresa", () => {
  it("apaga tudo da empresa, inclusive o Cérebro, sem travar no histórico", async () => {
    const C = await company(db, "Z");
    await db.query("delete from clients where id = $1", [C.id]);
    expect((await db.query("select count(*)::int as n from brain_items where client_id = $1", [C.id])).rows[0].n).toBe(0);
  });
});

describe("Agenda: histórico, remarcar e quem está livre", () => {
  it("agendamento pendente de aprovação trava o horário igual um marcado", async () => {
    const C = await company(db, "P");
    await db.query("insert into appointments (client_id, contact_id, professional_id, starts_at, ends_at, source, status) values ($1, $2, $3, '2026-11-05 10:00-03', '2026-11-05 11:00-03', 'online', 'pendente')", [C.id, C.ids.contact, C.ids.professional]);
    const free = (await db.as({ user: C.owner }, "select name from public.free_professionals($1, '2026-11-05 10:00-03', '2026-11-05 11:00-03')", [C.id])).rows;
    expect(free).toEqual([]); // "pendente" ainda não é "cancelado": continua ocupando o horário
    await rejects(db.query("insert into appointments (client_id, contact_id, professional_id, starts_at, ends_at, source) values ($1, $2, $3, '2026-11-05 10:30-03', '2026-11-05 11:30-03', 'equipe')", [C.id, C.ids.contact, C.ids.professional]));
  });
  it("registra quem marcou, remarcou e desmarcou (com motivo)", async () => {
    const C = await company(db, "H");
    const a = String((await db.query("insert into appointments (client_id, contact_id, professional_id, starts_at, ends_at, source) values ($1, $2, $3, '2026-11-03 10:00-03', '2026-11-03 11:00-03', 'ia') returning id", [C.id, C.ids.contact, C.ids.professional])).rows[0].id);
    expect((await db.query("select created_by_name from appointments where id = $1", [a])).rows[0].created_by_name).toBe("Naya (IA)");
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: C.owner })]);
    await db.query("select public.change_appointment($1, null, '2026-11-04 15:00-03')", [a]);
    await db.query("select public.change_appointment($1, 'cancelado', null, 'Cliente viajou')", [a]);
    await db.query("select set_config('request.jwt.claims', '', false)");
    const h = (await db.query("select action, actor_type, actor_name, detail from appointment_history where appointment_id = $1 order by id", [a])).rows;
    expect(h).toEqual([
      { action: "criado", actor_type: "ia", actor_name: "Naya (IA)", detail: null },
      { action: "remarcado", actor_type: "equipe", actor_name: "Dona", detail: "de 03/11 10:00 para 04/11 15:00" },
      { action: "cancelado", actor_type: "equipe", actor_name: "Dona", detail: "Cliente viajou" },
    ]);
    const end = (await db.query("select to_char(ends_at at time zone 'America/Sao_Paulo', 'HH24:MI') as fim from appointments where id = $1", [a])).rows[0].fim;
    expect(end).toBe("16:00"); // manteve 1 hora
  });

  it("remarcar para um horário ocupado é recusado com aviso claro", async () => {
    const C = await company(db, "O");
    // Tudo relativo ao horário real do appointment da fixture (nunca uma data fixa — ver o comentário no
    // primeiro teste deste arquivo).
    const slot = (await db.query(
      `select starts_at, ends_at, starts_at + interval '2 hours' as b_start, ends_at + interval '2 hours' as b_end,
              starts_at + interval '30 minutes' as mid_start, ends_at + interval '30 minutes' as mid_end,
              starts_at + interval '4 hours' as far_start, ends_at + interval '4 hours' as far_end
       from appointments where id = $1`,
      [C.ids.appointment],
    )).rows[0];
    const b = String((await db.query(
      "insert into appointments (client_id, contact_id, professional_id, starts_at, ends_at) values ($1, $2, $3, $4, $5) returning id",
      [C.id, C.ids.contact, C.ids.professional, slot.b_start, slot.b_end],
    )).rows[0].id);
    const msg = await rejects(db.as({ user: C.owner }, "select public.change_appointment($1, null, $2)", [b, slot.mid_start]));
    expect(msg).toContain("HORARIO_OCUPADO");
    const free = (await db.as({ user: C.owner }, "select name from public.free_professionals($1, $2, $3)", [C.id, slot.mid_start, slot.mid_end])).rows;
    expect(free).toEqual([]);
    const later = (await db.as({ user: C.owner }, "select name from public.free_professionals($1, $2, $3)", [C.id, slot.far_start, slot.far_end])).rows;
    expect(later).toEqual([{ name: "Ana" }]);
  });

  it("ninguém de outra empresa remarca o agendamento", async () => {
    const msg = await rejects(db.as({ user: A.owner }, "select public.change_appointment($1, 'cancelado')", [(await company(db, "X")).ids.appointment]));
    expect(msg).toMatch(/NAO_ENCONTRADO|SEM_PERMISSAO/);
  });
});

describe("Dados da empresa e documentos do Cérebro", () => {
  it("o dono salva CNPJ, CEP, endereço, telefone, e-mail e inauguração (só números no CNPJ e no CEP)", async () => {
    const C = await company(db, "E");
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: C.owner })]);
    await db.query("select public.update_client_details($1, $2)", [C.id, JSON.stringify({ cnpj: "11.222.333/0001-81", cep: "04101-000", street: "Rua das Flores", street_number: "123", phone: "(11) 3456-7890", email: "Contato@Studio.com", opened_on: "2019-03-15", timezone: "America/Manaus" })]);
    await db.query("select set_config('request.jwt.claims', '', false)");
    const r = (await db.query("select cnpj, cep, street, email, to_char(opened_on, 'YYYY-MM-DD') as opened, timezone from clients where id = $1", [C.id])).rows[0];
    expect(r).toEqual({ cnpj: "11222333000181", cep: "04101000", street: "Rua das Flores", email: "contato@studio.com", opened: "2019-03-15", timezone: "America/Manaus" });
    await rejects(db.as({ user: C.reception }, "select public.update_client_details($1, '{}')", [C.id]));
  });

  it("documento lido vira trecho de busca; pausado sai da busca", async () => {
    const C = await company(db, "D");
    const d = String((await db.query("insert into brain_documents (client_id, name, kind, status, content) values ($1, 'Tabela de preços', 'pdf', 'pronto', 'Limpeza de pele R$ 180') returning id", [C.id])).rows[0].id);
    expect((await db.query("select content from brain_chunks where document_id = $1", [d])).rows).toEqual([{ content: "Tabela de preços: Limpeza de pele R$ 180" }]);
    await db.query("update brain_documents set active = false where id = $1", [d]);
    expect((await db.query("select count(*)::int as n from brain_chunks where document_id = $1", [d])).rows[0].n).toBe(0);
  });
});

describe("Indicações", () => {
  it("o indicado agenda, comparece e quem indicou ganha a recompensa (uma vez só)", async () => {
    const C = await company(db, "I");
    const status = async () => (await db.query("select status from referrals where id = $1", [C.ids.referral])).rows[0].status;
    const a = String((await db.query("insert into appointments (client_id, contact_id, starts_at, ends_at) values ($1, $2, '2026-11-10 10:00-03', '2026-11-10 11:00-03') returning id", [C.id, C.ids.friend])).rows[0].id);
    expect(await status()).toBe("agendou");
    expect((await db.query("select count(*)::int as n from referral_rewards where referral_id = $1 and beneficiary = 'indicador'", [C.ids.referral])).rows[0].n).toBe(0);
    await db.query("update appointments set status = 'compareceu' where id = $1", [a]);
    await db.query("update appointments set status = 'compareceu' where id = $1", [a]);
    expect(await status()).toBe("compareceu");
    const r = (await db.query("select contact_id, description from referral_rewards where referral_id = $1 and beneficiary = 'indicador'", [C.ids.referral])).rows;
    expect(r).toEqual([{ contact_id: C.ids.contact, description: "10% de desconto" }]);
    const s = (await db.as({ user: C.owner }, "select public.referral_summary($1, '2026-01-01', $2) as s", [C.id, addDaysISO(30)])).rows[0].s as Record<string, unknown>;
    expect(s).toMatchObject({ referrals: 1, scheduled: 1, attended: 1, rewards_to_deliver: 2 });
    expect(Number(s.conversion)).toBe(1);
  });

  it("a recepção (sem Campanhas) não vê as indicações; outra empresa também não", async () => {
    expect((await db.as({ user: A.reception }, "select count(*)::int as n from referrals where client_id = $1", [A.id])).rows[0].n).toBe(0);
    const other = await company(db, "J");
    const s = (await db.as({ user: other.owner }, "select * from public.referral_stats($1, '2026-01-01', $2)", [A.id, addDaysISO(30)])).rows;
    expect(s).toEqual([]);
  });
});

describe("Reserva de horário da página online", () => {
  it("horário reservado por alguém some do 'Quem está livre?' até a reserva vencer", async () => {
    const C = await company(db, "R");
    const free = async () => (await db.as({ user: C.owner }, "select name from public.free_professionals($1, '2026-12-01 10:00-03', '2026-12-01 11:00-03')", [C.id])).rows;
    expect(await free()).toEqual([{ name: "Ana" }]);
    await db.query("insert into booking_holds (client_id, professional_id, starts_at, ends_at, token) values ($1, $2, '2026-12-01 10:00-03', '2026-12-01 11:00-03', 'abc')", [C.id, C.ids.professional]);
    expect(await free()).toEqual([]);
    await db.query("update booking_holds set expires_at = now() - interval '1 minute' where token = 'abc'");
    expect(await free()).toEqual([{ name: "Ana" }]);
  });

  it("quem cuida de campanhas põe na fila só mensagens de campanha da própria empresa", async () => {
    const B = await company(db, "U");
    await db.query("update roles set perms = perms || '{campanhas}' where client_id = $1 and name = 'Recepção'", [A.id]);
    const camp = String((await db.query("select id from campaigns where client_id = $1", [A.id])).rows[0].id);
    const campB = String((await db.query("select id from campaigns where client_id = $1", [B.id])).rows[0].id);
    const ins = (client: string, contact: string, campaign: string | null) =>
      db.as({ user: A.reception }, "insert into crm_tasks (client_id, contact_id, kind, message, campaign_id, send_after) values ($1, $2, 'mensagem_ia', 'Oi', $3, now() + interval '1 day')", [client, contact, campaign]);
    await ins(A.id, A.ids.contact, camp);
    await rejects(ins(A.id, A.ids.contact, null)); // fila do Radar: precisa da permissão do Radar
    await rejects(ins(B.id, B.ids.contact, campB)); // outra empresa
    await rejects(ins(A.id, A.ids.contact, campB)); // campanha de outra empresa
    // (cada comando do teste é desfeito no fim; por isso grava direto e confere o que a pessoa vê e pode cancelar)
    await db.query("insert into crm_tasks (client_id, contact_id, kind, message, campaign_id) values ($1, $2, 'mensagem_ia', 'Oi', $3), ($1, $2, 'mensagem_ia', 'Radar', null)", [A.id, A.ids.contact, camp]);
    expect((await db.as({ user: A.reception }, "select count(*)::int as n from crm_tasks")).rows[0].n).toBe(1); // vê só as da campanha
    expect((await db.as({ user: A.reception }, "update crm_tasks set status = 'cancelada' where client_id = $1 returning id", [A.id])).rowCount).toBe(1);
  });
});

describe("Chat da equipe", () => {
  it("grupo de setor só para quem é do setor; ninguém escreve em nome de outro; outra empresa não vê", async () => {
    const C = await company(db, "Q");
    const other = await company(db, "R");
    const dept = (name: string) => db.query("insert into departments (client_id, name) values ($1, $2) returning id", [C.id, name]).then((r) => String(r.rows[0].id));
    const rec = await dept("Recepcao"), com = await dept("Comercial");
    await db.query("update members set department_id = $1 where client_id = $2 and user_id = $3", [rec, C.id, C.reception]);
    const room = async (d: string) => String((await db.query("select id from team_rooms where department_id = $1", [d])).rows[0].id);
    const roomRec = await room(rec), roomCom = await room(com);
    const seen = (await db.as({ user: C.reception }, "select name from team_rooms order by name")).rows.map((r) => r.name);
    expect(seen).toEqual(["Geral", "Recepcao"]); // não vê o Comercial nem os grupos da outra empresa
    expect((await db.as({ user: C.owner }, "select count(*)::int as n from team_rooms")).rows[0].n).toBe(4); // dono vê todos (Geral, Recepção da fixture, os dois novos)
    const msg = await db.as({ user: C.reception }, "insert into team_messages (client_id, room_id, user_id, author_name, body) values ($1, $2, $3, 'Dono', 'Oi') returning user_id, author_name", [C.id, roomRec, C.owner]);
    expect(msg.rows[0].user_id).toBe(C.reception); // o autor é sempre quem está logado
    expect(msg.rows[0].author_name).toBe("Recepção");
    await rejects(db.as({ user: C.reception }, "insert into team_messages (client_id, room_id, body) values ($1, $2, 'Oi')", [C.id, roomCom]));
    await rejects(db.as({ user: C.reception }, "insert into team_rooms (client_id, name) values ($1, 'Fofoca')", [C.id])); // criar grupo é do dono
    const otherGeneral = String((await db.query("select id from team_rooms where client_id = $1 and is_general", [other.id])).rows[0].id);
    await rejects(db.as({ user: C.owner }, "insert into team_messages (client_id, room_id, body) values ($1, $2, 'Oi')", [other.id, otherGeneral]));
    expect((await db.as({ user: C.owner }, "select count(*)::int as n from team_messages where room_id = $1", [otherGeneral])).rows[0].n).toBe(0);
  });

  it("apaga mensagem: só quem mandou ou quem tem a permissão de equipe", async () => {
    const C = await company(db, "T");
    const general = String((await db.query("select id from team_rooms where client_id = $1 and is_general", [C.id])).rows[0].id);
    const recMsg = String((await db.query("insert into team_messages (client_id, room_id, user_id, body) values ($1, $2, $3, 'Da recepção') returning id", [C.id, general, C.reception])).rows[0].id);
    const ownerMsg = String((await db.query("insert into team_messages (client_id, room_id, user_id, body) values ($1, $2, $3, 'Do dono') returning id", [C.id, general, C.owner])).rows[0].id);
    // Recepção não tem a permissão "equipe": não apaga mensagem de outra pessoa...
    expect((await db.as({ user: C.reception }, "delete from team_messages where id = $1", [ownerMsg])).rowCount).toBe(0);
    // ...mas apaga a própria.
    expect((await db.as({ user: C.reception }, "delete from team_messages where id = $1", [recMsg])).rowCount).toBe(1);
    // O dono (permissão "equipe") apaga mensagem de qualquer pessoa, mesmo não sendo o autor.
    expect((await db.as({ user: C.owner }, "delete from team_messages where id = $1", [ownerMsg])).rowCount).toBe(1);
  });

  it("conta as não lidas de cada grupo", async () => {
    const C = await company(db, "N");
    const general = String((await db.query("select id from team_rooms where client_id = $1 and is_general", [C.id])).rows[0].id);
    await db.query("insert into team_messages (client_id, room_id, user_id, body) values ($1, $2, $3, 'Um'), ($1, $2, $3, 'Dois')", [C.id, general, C.owner]);
    const rows = (await db.as({ user: C.reception }, "select room_id, unread from team_unread($1)", [C.id])).rows;
    expect(Number(rows.find((r) => r.room_id === general)?.unread)).toBe(3); // 2 novas + a da fixture
    const mine = (await db.as({ user: C.owner }, "select unread from team_unread($1) where room_id = $2", [C.id, general])).rows[0];
    expect(Number(mine.unread)).toBe(0); // as próprias não contam
  });
});

describe("Conversas da equipe", () => {
  it("protocolo por dia, nota interna com o autor certo e motivo de encerramento no relatório", async () => {
    const C = await company(db, "P");
    const proto = String((await db.query("select protocol from conversations where id = $1", [C.ids.conversation])).rows[0].protocol);
    expect(proto).toMatch(/^\d{8}-0001$/);
    const next = await db.query("insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning protocol", [C.id, C.ids.contact, C.ids.channel]);
    expect(String(next.rows[0].protocol)).toBe(proto.replace(/-0001$/, "-0002"));
    const note = await db.as({ user: C.reception }, "insert into conversation_notes (client_id, conversation_id, author_name, body) values ($1, $2, 'Dona', 'Ligar amanhã') returning author_name", [C.id, C.ids.conversation]);
    expect(note.rows[0].author_name).toBe("Recepção");
    const other = await company(db, "O");
    expect((await db.as({ user: other.owner }, "select count(*)::int as n from conversation_notes where conversation_id = $1", [C.ids.conversation])).rows[0].n).toBe(0);
    expect((await db.as({ user: C.owner }, "select count(*)::int as n from close_reasons")).rows[0].n).toBe(6);
    await db.query("update conversations set status = 'encerrada', close_reason = 'Agendou' where id = $1", [C.ids.conversation]);
    const rep = (await db.as({ user: C.owner }, "select reason, total from close_reasons_report($1, now() - interval '1 day', now() + interval '1 day')", [C.id])).rows;
    expect(rep.map((r) => [r.reason, Number(r.total)])).toEqual([["Agendou", 1]]);
    expect((await db.as({ user: other.owner }, "select count(*)::int as n from close_reasons_report($1, now() - interval '1 day', now() + interval '1 day')", [C.id])).rows[0].n).toBe(0);
  });
});

describe("Áudios das conversas", () => {
  it("só quem atende conversas da empresa grava e ouve; outra empresa não", async () => {
    const C = await company(db, "S");
    const other = await company(db, "T2");
    const path = `${C.id}/${C.ids.conversation}/a.webm`;
    await db.as({ user: C.reception }, "insert into storage.objects (bucket_id, name) values ('conversas', $1)", [path]);
    await rejects(db.as({ user: C.reception }, "insert into storage.objects (bucket_id, name) values ('conversas', $1)", [`${other.id}/x/a.webm`]));
    await db.query("insert into storage.objects (bucket_id, name) values ('conversas', $1)", [path]);
    expect((await db.as({ user: C.reception }, "select count(*)::int as n from storage.objects where bucket_id = 'conversas' and name = $1", [path])).rows[0].n).toBe(1);
    expect((await db.as({ user: other.owner }, "select count(*)::int as n from storage.objects where bucket_id = 'conversas' and name = $1", [path])).rows[0].n).toBe(0);
  });
});

describe("Imagens dos modelos e respostas rápidas", () => {
  it("só quem cuida do Radar ou das configurações envia, e só na pasta da própria empresa", async () => {
    const C = await company(db, "M");
    const other = await company(db, "M2");
    await db.as({ user: C.owner }, "insert into storage.objects (bucket_id, name) values ('midias', $1)", [`${C.id}/a.png`]);
    await rejects(db.as({ user: C.owner }, "insert into storage.objects (bucket_id, name) values ('midias', $1)", [`${other.id}/a.png`]));
    await rejects(db.as({ user: C.reception }, "insert into storage.objects (bucket_id, name) values ('midias', $1)", [`${C.id}/b.png`]));
    await db.query("update message_templates set image_url = 'x' where client_id = $1", [C.id]);
    await db.query("update quick_replies set image_url = 'x' where client_id = $1", [C.id]);
  });
});

describe("Etiquetas na conversa", () => {
  it("quem atende conversas etiqueta o contato da própria empresa; outra empresa não", async () => {
    const C = await company(db, "E");
    const other = await company(db, "F");
    const r = await db.as({ user: C.reception }, "select set_contact_tags($1, array['VIP', ' orçamento ', 'vip', '']) as t", [C.ids.contact]);
    expect(r.rows[0].t).toEqual(["orçamento", "vip"]);
    await rejects(db.as({ user: other.owner }, "select set_contact_tags($1, array['x'])", [C.ids.contact]));
    await rejects(db.as("anon", "select set_contact_tags($1, array['x'])", [C.ids.contact]));
  });

  it("a Recepção (Satisfação sem Contatos) registra a resposta ao NPS", async () => {
    const C = await company(db, "G");
    const r = await db.as({ user: C.reception }, "update nps_responses set reply_text = 'Obrigada!', replied_at = now() where id = $1 returning id", [C.ids.nps]);
    expect(r.rowCount).toBe(1);
  });
});

