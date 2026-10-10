// Pesquisas (extensão do NPS): RLS/isolamento entre empresas, a permissão 'nps' controlando escrita, o índice
// único de deduplicação de resposta anônima, as chaves compostas por tenant (add_tenant_keys) e survey_results().
// A página pública (/p/[token]) e as actions do painel usam o client de sessão/admin — o que se testa aqui é a
// camada de banco de que elas dependem, como tests/integration/automacoes-ui.test.ts.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let surveyManager: string; // membro da empresa A com um perfil que TEM a permissão 'nps' (não é dono)
let noAccess: string; // membro da empresa A com um perfil SEM a permissão 'nps' (os perfis padrão — Recepção,
// Atendente, Gerente — já têm 'nps' por padrão neste projeto; este é um perfil restrito só pra este teste)

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "AA");
  B = await company(db, "BB");
  surveyManager = randomUUID();
  noAccess = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, 'pesquisas@teste.naya'), ($2, 'sem-acesso@teste.naya')", [surveyManager, noAccess]);
  const roleId = (await db.query("insert into roles (client_id, name, perms) values ($1, 'Satisfação', '{nps}') returning id", [A.id])).rows[0].id;
  const noAccessRoleId = (await db.query("insert into roles (client_id, name, perms) values ($1, 'Financeiro', '{agenda}') returning id", [A.id])).rows[0].id;
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, 'Gerente de satisfação'), ($1, $4, $5, 'Sem acesso ao NPS')", [A.id, surveyManager, roleId, noAccess, noAccessRoleId]);
}, 60000);
afterAll(async () => db?.close());

describe("Permissão 'nps' e isolamento entre empresas", () => {
  it("quem não tem a permissão 'nps' não consegue ver nem alterar pesquisas", async () => {
    const ver = await db.as({ user: noAccess }, "select id from surveys where id = $1", [A.ids.survey]);
    expect(ver.rows).toHaveLength(0);
    const alterar = await db.as({ user: noAccess }, "update surveys set name = 'hackeado' where id = $1 returning id", [A.ids.survey]);
    expect(alterar.rows).toHaveLength(0);
  });

  it("quem tem 'nps' (sem ser dono) consegue criar, ver e editar normalmente — toda pesquisa nova nasce em rascunho", async () => {
    const criada = await db.as({ user: surveyManager }, "insert into surveys (client_id, name) values ($1, 'Nova pesquisa') returning id, status", [A.id]);
    expect(criada.rows).toHaveLength(1);
    expect(criada.rows[0].status).toBe("rascunho");
    const editada = await db.as({ user: surveyManager }, "update surveys set name = 'Editada' where id = $1 returning name", [A.ids.survey]);
    expect(editada.rows[0].name).toBe("Editada");
  });

  it("ninguém da empresa B vê ou altera pesquisa/pergunta/convite/resposta da empresa A", async () => {
    for (const [table, id] of [["surveys", A.ids.survey], ["survey_questions", A.ids.surveyQuestion], ["survey_invites", A.ids.surveyInvite], ["survey_responses", A.ids.surveyResponse]]) {
      const r = await db.as({ user: B.owner }, `select id from ${table} where id = $1`, [id]);
      expect(r.rows, `${table} vazou para a empresa B`).toHaveLength(0);
    }
  });

  it("não é possível mover uma pesquisa pra outra empresa que a pessoa não administra (client_id)", async () => {
    let error = "";
    try {
      await db.as({ user: surveyManager }, "update surveys set client_id = $1 where id = $2", [B.id, A.ids.survey]);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/row-level security/i);
    const row = (await db.query("select client_id from surveys where id = $1", [A.ids.survey])).rows[0];
    expect(row.client_id).toBe(A.id);
  });
});

describe("Rascunho → Ativa (publicação)", () => {
  it("pesquisa nova nasce em rascunho e não aceita resposta (acceptsResponses trata rascunho como não-ativa)", async () => {
    const row = (await db.query("insert into surveys (client_id, name) values ($1, 'Rascunho novo') returning status", [A.id])).rows[0];
    expect(row.status).toBe("rascunho");
  });

  it("publicar (rascunho -> ativa) funciona pela sessão de quem tem 'nps'", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Vai publicar') returning id", [A.id])).rows[0].id;
    const r = await db.as({ user: surveyManager }, "update surveys set status = 'ativa' where id = $1 and status = 'rascunho' returning status", [survey]);
    expect(r.rows[0].status).toBe("ativa");
  });

  it("ninguém da empresa B consegue publicar (nem tocar de forma alguma) um rascunho da empresa A", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Rascunho de A') returning id", [A.id])).rows[0].id;
    const r = await db.as({ user: B.owner }, "update surveys set status = 'ativa' where id = $1 returning id", [survey]);
    expect(r.rows).toHaveLength(0);
    const row = (await db.query("select status from surveys where id = $1", [survey])).rows[0];
    expect(row.status).toBe("rascunho"); // continua rascunho, ninguém de fora publicou por ela
  });

  it("encerrada e arquivada continuam existindo como estados além de rascunho/ativa, e todos passam pelo mesmo check constraint", async () => {
    for (const status of ["rascunho", "ativa", "encerrada", "arquivada"]) {
      const r = await db.query("insert into surveys (client_id, name, status) values ($1, $2, $3) returning status", [A.id, `Teste ${status}`, status]);
      expect(r.rows[0].status).toBe(status);
    }
    let error = "";
    try {
      await db.query("insert into surveys (client_id, name, status) values ($1, 'Status inválido', 'publicada')", [A.id]);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/check constraint|violat/i);
  });
});

describe("Chaves compostas por tenant (add_tenant_keys)", () => {
  it("uma pergunta não pode referenciar um ponto de contato de OUTRA empresa", async () => {
    const touchpointB = (await db.query("select id from nps_touchpoints where client_id = $1 limit 1", [B.id])).rows[0].id;
    let error = "";
    try {
      await db.query("insert into survey_questions (survey_id, client_id, type, text, touchpoint_id) values ($1, $2, 'nps', 'x', $3)", [A.ids.survey, A.id, touchpointB]);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/foreign key|violat/i);
  });

  it("apagar a empresa apaga em cascata survey/pergunta/convite/resposta/resposta-de-pergunta, sem sobrar nada", async () => {
    const temp = await company(db, "CC");
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Temporária') returning id", [temp.id])).rows[0].id;
    const question = (await db.query("insert into survey_questions (survey_id, client_id, type, text) values ($1, $2, 'texto_aberto', 'x') returning id", [survey, temp.id])).rows[0].id;
    const invite = (await db.query("insert into survey_invites (survey_id, client_id, contact_id, created_at) values ($1, $2, $3, now() - interval '90 days') returning id", [survey, temp.id, temp.ids.contact])).rows[0].id;
    const response = (await db.query("insert into survey_responses (survey_id, client_id, invite_id) values ($1, $2, $3) returning id", [survey, temp.id, invite])).rows[0].id;
    await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, '{\"text\":\"oi\"}')", [response, question, temp.id]);

    await db.query("delete from clients where id = $1", [temp.id]);

    expect((await db.query("select 1 from surveys where id = $1", [survey])).rows).toHaveLength(0);
    expect((await db.query("select 1 from survey_questions where id = $1", [question])).rows).toHaveLength(0);
    expect((await db.query("select 1 from survey_invites where id = $1", [invite])).rows).toHaveLength(0);
    expect((await db.query("select 1 from survey_responses where id = $1", [response])).rows).toHaveLength(0);
    expect((await db.query("select 1 from survey_answers where response_id = $1", [response])).rows).toHaveLength(0);
  });
});

describe("Deduplicação de resposta anônima (survey_responses_dedupe_idx)", () => {
  it("duas respostas com o mesmo dedupe_key na MESMA pesquisa: a segunda é recusada", async () => {
    const survey = (await db.query("insert into surveys (client_id, name, mode) values ($1, 'Anônima', 'anonima') returning id", [A.id])).rows[0].id;
    await db.query("insert into survey_responses (survey_id, client_id, dedupe_key) values ($1, $2, 'cookie-x')", [survey, A.id]);
    let error = "";
    try {
      await db.query("insert into survey_responses (survey_id, client_id, dedupe_key) values ($1, $2, 'cookie-x')", [survey, A.id]);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/duplicate key|unique/i);
  });

  it("o MESMO dedupe_key em pesquisas DIFERENTES nunca colide (o bloqueio é por pesquisa)", async () => {
    const s1 = (await db.query("insert into surveys (client_id, name, mode) values ($1, 'Anônima 1', 'anonima') returning id", [A.id])).rows[0].id;
    const s2 = (await db.query("insert into surveys (client_id, name, mode) values ($1, 'Anônima 2', 'anonima') returning id", [A.id])).rows[0].id;
    await db.query("insert into survey_responses (survey_id, client_id, dedupe_key) values ($1, $2, 'cookie-y')", [s1, A.id]);
    const r = await db.query("insert into survey_responses (survey_id, client_id, dedupe_key) values ($1, $2, 'cookie-y') returning id", [s2, A.id]);
    expect(r.rows).toHaveLength(1);
  });

  it("duas respostas SEM dedupe_key (identificadas) nunca colidem entre si", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Identificada') returning id", [A.id])).rows[0].id;
    await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2)", [survey, A.id]);
    const r = await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2) returning id", [survey, A.id]);
    expect(r.rows).toHaveLength(1);
  });
});

describe("Convite identificado: uma resposta por convite (claim atômico, mesmo padrão de nps_invites)", () => {
  it("duas 'tentativas' reivindicando o mesmo convite ao mesmo tempo: só uma ganha", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Convite único') returning id", [A.id])).rows[0].id;
    const invite = (await db.query("insert into survey_invites (survey_id, client_id, contact_id, created_at) values ($1, $2, $3, now() - interval '90 days') returning id", [survey, A.id, A.ids.contact])).rows[0].id;
    const claim = () => db.query("update survey_invites set answered_at = now() where id = $1 and answered_at is null returning id", [invite]);
    const [r1, r2] = await Promise.all([claim(), claim()]);
    const claimed = [...r1.rows, ...r2.rows];
    expect(claimed).toHaveLength(1);
  });
});

describe("survey_results(): números calculados no banco, isolados por pesquisa", () => {
  it("pergunta nps: conta respondidas e calcula o NPS a partir das notas", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Resultado NPS') returning id", [A.id])).rows[0].id;
    const question = (await db.query("insert into survey_questions (survey_id, client_id, type, text) values ($1, $2, 'nps', 'Nota?') returning id", [survey, A.id])).rows[0].id;
    for (const score of [10, 9, 10, 2]) {
      const response = (await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2) returning id", [survey, A.id])).rows[0].id;
      await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [response, question, A.id, JSON.stringify({ score })]);
    }
    const r = (await db.query("select survey_results($1) as r", [survey])).rows[0].r as { responses: number; questions: { answered: number; nps: number }[] };
    expect(r.responses).toBe(4);
    expect(r.questions[0].answered).toBe(4);
    expect(r.questions[0].nps).toBe(50); // 3 promotores (>=9), 1 detrator (<=6): (3-1)*100/4 = 50
  });

  it("pergunta de escolha única: conta por opção, sem misturar com outra pesquisa", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Resultado escolha') returning id", [A.id])).rows[0].id;
    const question = (await db.query("insert into survey_questions (survey_id, client_id, type, text, options) values ($1, $2, 'escolha_unica', 'Qual?', $3) returning id", [survey, A.id, JSON.stringify(["Manhã", "Tarde"])])).rows[0].id;
    for (const option of ["Manhã", "Manhã", "Tarde"]) {
      const response = (await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2) returning id", [survey, A.id])).rows[0].id;
      await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [response, question, A.id, JSON.stringify({ option })]);
    }
    const r = (await db.query("select survey_results($1) as r", [survey])).rows[0].r as { questions: { option_counts: Record<string, number> }[] };
    expect(r.questions[0].option_counts).toEqual({ Manhã: 2, Tarde: 1 });
  });

  it("pergunta sim/não: conta Sim e Não corretamente", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Resultado sim/não') returning id", [A.id])).rows[0].id;
    const question = (await db.query("insert into survey_questions (survey_id, client_id, type, text) values ($1, $2, 'sim_nao', 'Renova?') returning id", [survey, A.id])).rows[0].id;
    for (const bool of [true, true, false]) {
      const response = (await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2) returning id", [survey, A.id])).rows[0].id;
      await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [response, question, A.id, JSON.stringify({ bool })]);
    }
    const r = (await db.query("select survey_results($1) as r", [survey])).rows[0].r as { questions: { option_counts: Record<string, number> }[] };
    expect(r.questions[0].option_counts).toEqual({ true: 2, false: 1 });
  });

  it("pergunta de múltiplas respostas: cada opção marcada soma 1, mesmo quando combinada com outras na mesma resposta", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Resultado múltipla') returning id", [A.id])).rows[0].id;
    const question = (await db.query("insert into survey_questions (survey_id, client_id, type, text, options) values ($1, $2, 'multipla_escolha', 'Quais?', $3) returning id", [survey, A.id, JSON.stringify(["Pilates", "Funcional", "Dança"])])).rows[0].id;
    for (const options of [["Pilates", "Funcional"], ["Pilates"], ["Dança"]]) {
      const response = (await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2) returning id", [survey, A.id])).rows[0].id;
      await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [response, question, A.id, JSON.stringify({ options })]);
    }
    const r = (await db.query("select survey_results($1) as r", [survey])).rows[0].r as { questions: { answered: number; option_counts: Record<string, number> }[] };
    expect(r.questions[0].answered).toBe(3); // 3 respostas, mesmo que uma delas tenha marcado 2 opções
    expect(r.questions[0].option_counts).toEqual({ Pilates: 2, Funcional: 1, Dança: 1 });
  });

  it("pesquisa sem nenhuma resposta: 0 respostas, perguntas aparecem zeradas (sem erro)", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Vazia') returning id", [A.id])).rows[0].id;
    await db.query("insert into survey_questions (survey_id, client_id, type, text) values ($1, $2, 'texto_aberto', 'Algo?')", [survey, A.id]);
    const r = (await db.query("select survey_results($1) as r", [survey])).rows[0].r as { responses: number; questions: { answered: number; texts: string[] }[] };
    expect(r.responses).toBe(0);
    expect(r.questions[0].answered).toBe(0);
    expect(r.questions[0].texts).toEqual([]);
  });

  // survey_results() não recebe client_id nenhum — ela confia inteiramente na RLS de quem chama (mesmo padrão
  // de nps_report). Isso só é seguro se, chamada pela sessão de outra empresa, ela devolver zero em vez dos
  // números reais de B. Testado via sessão real (db.as), não direto no banco, porque é exatamente essa a
  // chamada que a tela de Resultados faz.
  it("chamando survey_results de uma pesquisa de OUTRA empresa pela sessão: devolve zero, nunca os números reais", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Da empresa A') returning id", [A.id])).rows[0].id;
    const question = (await db.query("insert into survey_questions (survey_id, client_id, type, text) values ($1, $2, 'nps', 'Nota?') returning id", [survey, A.id])).rows[0].id;
    const response = (await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2) returning id", [survey, A.id])).rows[0].id;
    await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, '{\"score\": 10}')", [response, question, A.id]);

    const r = await db.as({ user: B.owner }, "select survey_results($1) as r", [survey]);
    const result = r.rows[0].r as { responses: number; questions: unknown[] };
    expect(result.responses).toBe(0); // RLS de survey_responses filtra: B não administra a pesquisa de A
    expect(result.questions).toEqual([]); // RLS de survey_questions também filtra
  });
});

describe("survey_responses_feed(): lista única de respostas pra 'Responder a Pesquisas'", () => {
  it("junta nota (nps), comentário (texto aberto) e contato (via convite) numa linha por resposta", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Feed 1') returning id", [A.id])).rows[0].id;
    const qNps = (await db.query("insert into survey_questions (survey_id, client_id, type, text, sort) values ($1, $2, 'nps', 'Nota?', 0) returning id", [survey, A.id])).rows[0].id;
    const qTexto = (await db.query("insert into survey_questions (survey_id, client_id, type, text, sort) values ($1, $2, 'texto_aberto', 'Comentário?', 1) returning id", [survey, A.id])).rows[0].id;
    const invite = (await db.query("insert into survey_invites (survey_id, client_id, contact_id, created_at) values ($1, $2, $3, now() - interval '90 days') returning id", [survey, A.id, A.ids.contact])).rows[0].id;
    const response = (await db.query("insert into survey_responses (survey_id, client_id, invite_id, conversation_id) values ($1, $2, $3, $4) returning id", [survey, A.id, invite, A.ids.conversation])).rows[0].id;
    await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, '{\"score\": 4}')", [response, qNps, A.id]);
    await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, '{\"text\": \"App trava direto\"}')", [response, qTexto, A.id]);

    const r = (await db.query("select survey_responses_feed($1) as f", [A.id])).rows[0].f as Array<{
      id: string; survey_name: string; mode: string; score: number; score_type: string; comment: string;
      contact_name: string; contact_phone: string; conversation_id: string; answered_count: number;
    }>;
    const row = r.find((x) => x.id === response)!;
    expect(row.survey_name).toBe("Feed 1");
    expect(row.mode).toBe("identificada");
    expect(row.score).toBe(4);
    expect(row.score_type).toBe("nps");
    expect(row.comment).toBe("App trava direto");
    expect(row.contact_name).toBe("Carla");
    expect(row.contact_phone).toBe("5511987654321");
    expect(row.conversation_id).toBe(A.ids.conversation);
    expect(row.answered_count).toBe(2);
  });

  it("resposta anônima (sem convite): mode 'anonima', contato nulo, sem quebrar a função", async () => {
    const survey = (await db.query("insert into surveys (client_id, name, mode) values ($1, 'Feed anônima', 'anonima') returning id", [A.id])).rows[0].id;
    const response = (await db.query("insert into survey_responses (survey_id, client_id, dedupe_key) values ($1, $2, 'feed-anon') returning id", [survey, A.id])).rows[0].id;
    const r = (await db.query("select survey_responses_feed($1) as f", [A.id])).rows[0].f as Array<{ id: string; mode: string; contact_id: string | null; contact_name: string | null; score: number | null }>;
    const row = r.find((x) => x.id === response)!;
    expect(row.mode).toBe("anonima");
    expect(row.contact_id).toBeNull();
    expect(row.contact_name).toBeNull();
    expect(row.score).toBeNull();
  });

  it("ninguém da empresa B vê respostas de A no feed, mesmo chamando com o client_id de A pela sessão de B", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Feed isolado') returning id", [A.id])).rows[0].id;
    await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2)", [survey, A.id]);
    const r = await db.as({ user: B.owner }, "select survey_responses_feed($1) as f", [A.id]);
    expect((r.rows[0].f as unknown[])).toEqual([]); // RLS de survey_responses filtra: B não administra nada de A
  });

  it("colunas de resposta (reply_*) existem, aceitam 'email'/'fila' e rejeitam qualquer outro valor", async () => {
    const survey = (await db.query("insert into surveys (client_id, name) values ($1, 'Feed resposta') returning id", [A.id])).rows[0].id;
    const response = (await db.query("insert into survey_responses (survey_id, client_id) values ($1, $2) returning id", [survey, A.id])).rows[0].id;
    const ok = await db.query("update survey_responses set reply_text = 'Obrigado!', reply_channel = 'fila', replied_at = now(), replied_by_name = 'Ana' where id = $1 returning reply_channel", [response]);
    expect(ok.rows[0].reply_channel).toBe("fila");
    let error = "";
    try {
      await db.query("update survey_responses set reply_channel = 'whatsapp' where id = $1", [response]);
    } catch (e) {
      error = (e as Error).message;
    }
    expect(error).toMatch(/check constraint|violat/i);
  });
});

describe("survey_responses_page(): Respostas do NPS paginadas no banco", () => {
  type Page = { total: number; rows: Array<{ id: string; mode: string; score: number | null; score_type: string | null; comment: string | null; replied_at: string | null; contact_name: string | null; survey_id: string; answered_count: number }> };
  const page = async (args: { status?: string; survey?: string | null; search?: string; limit?: number; offset?: number } = {}, who?: { user: string }, clientId = () => A.id) => {
    const params = [clientId(), args.status ?? "todas", args.survey ?? null, args.search ?? "", args.limit ?? 25, args.offset ?? 0];
    const sql = "select survey_responses_page($1, $2, $3, $4, $5, $6) as p";
    return (await (who ? db.as(who, sql, params) : db.query(sql, params))).rows[0].p as Page;
  };
  let surveyId: string; // pesquisa identificada com 12 respostas (notas 0..11 → algumas baixas), 3 com retorno da equipe
  let anonId: string; // pesquisa anônima com 3 respostas
  const ids: string[] = [];

  beforeAll(async () => {
    surveyId = String((await db.query("insert into surveys (client_id, name) values ($1, 'Paginada') returning id", [A.id])).rows[0].id);
    anonId = String((await db.query("insert into surveys (client_id, name, mode) values ($1, 'Paginada anônima', 'anonima') returning id", [A.id])).rows[0].id);
    const qNps = (await db.query("insert into survey_questions (survey_id, client_id, type, text, sort) values ($1, $2, 'nps', 'Nota?', 0) returning id", [surveyId, A.id])).rows[0].id;
    const qTexto = (await db.query("insert into survey_questions (survey_id, client_id, type, text, sort) values ($1, $2, 'texto_aberto', 'Comentário?', 1) returning id", [surveyId, A.id])).rows[0].id;
    const qAnon = (await db.query("insert into survey_questions (survey_id, client_id, type, text, sort) values ($1, $2, 'nps', 'Nota?', 0) returning id", [anonId, A.id])).rows[0].id;
    for (let i = 0; i < 12; i++) {
      const invite = (await db.query("insert into survey_invites (survey_id, client_id, contact_id, created_at) values ($1, $2, $3, now() - interval '90 days') returning id", [surveyId, A.id, A.ids.contact])).rows[0].id;
      const r = (await db.query(
        "insert into survey_responses (survey_id, client_id, invite_id, created_at, replied_at, reply_text, reply_channel) values ($1, $2, $3, now() - ($4 || ' minutes')::interval, $5, $6, $7) returning id",
        [surveyId, A.id, invite, String(i + 1), i % 4 === 0 ? new Date().toISOString() : null, i % 4 === 0 ? "Obrigado!" : null, i % 4 === 0 ? "fila" : null],
      )).rows[0].id;
      ids.push(String(r));
      await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [r, qNps, A.id, JSON.stringify({ score: i })]);
      if (i % 3 === 0) await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [r, qTexto, A.id, JSON.stringify({ text: i === 3 ? "Atendimento DEMOROU muito" : `Comentário número ${i}` })]);
    }
    for (let i = 0; i < 3; i++) {
      const r = (await db.query("insert into survey_responses (survey_id, client_id, dedupe_key, created_at) values ($1, $2, $3, now() - ($4 || ' minutes')::interval) returning id", [anonId, A.id, `pg-anon-${i}`, String(i + 20)])).rows[0].id;
      await db.query("insert into survey_answers (response_id, question_id, client_id, value) values ($1, $2, $3, $4)", [r, qAnon, A.id, JSON.stringify({ score: 2 })]);
    }
  }, 60000);

  it("pagina: limite, deslocamento e total; páginas não se repetem e seguem do mais novo para o mais antigo", async () => {
    const first = await page({ survey: surveyId, limit: 5, offset: 0 });
    const second = await page({ survey: surveyId, limit: 5, offset: 5 });
    const third = await page({ survey: surveyId, limit: 5, offset: 10 });
    expect([first.total, second.total, third.total]).toEqual([12, 12, 12]);
    expect([first.rows.length, second.rows.length, third.rows.length]).toEqual([5, 5, 2]);
    const all = [...first.rows, ...second.rows, ...third.rows].map((r) => r.id);
    expect(new Set(all).size).toBe(12);
    expect(all).toEqual(ids); // ids foram criados do mais novo (i=0, 1 min atrás) para o mais antigo
  });

  it("a linha traz nota, tipo, comentário e quantidade de respostas, como no feed", async () => {
    const row = (await page({ survey: surveyId, limit: 1, offset: 3 })).rows[0]; // i = 3
    expect(row.score).toBe(3);
    expect(row.score_type).toBe("nps");
    expect(row.comment).toBe("Atendimento DEMOROU muito");
    expect(row.answered_count).toBe(2);
    expect(row.contact_name).toBe("Carla");
  });

  it("limite é contido entre 1 e 100 e deslocamento negativo vira 0", async () => {
    expect((await page({ survey: surveyId, limit: 1000 })).rows.length).toBe(12);
    expect((await page({ survey: surveyId, limit: 0 })).rows.length).toBe(1);
    expect((await page({ survey: surveyId, limit: 3, offset: -50 })).rows.map((r) => r.id)).toEqual(ids.slice(0, 3));
  });

  it("abas: baixa, identificada, anônima, sem retorno e sem retorno com nota baixa", async () => {
    const baixa = await page({ survey: surveyId, status: "baixa", limit: 100 });
    expect(baixa.total).toBe(7); // notas 0..6
    expect(baixa.rows.every((r) => (r.score as number) <= 6)).toBe(true);
    expect((await page({ survey: surveyId, status: "anonima" })).total).toBe(0);
    expect((await page({ survey: anonId, status: "anonima" })).total).toBe(3);
    expect((await page({ survey: surveyId, status: "identificada" })).total).toBe(12);
    expect((await page({ survey: anonId, status: "identificada" })).total).toBe(0);
    // sem retorno: tira as respondidas (i = 0, 4, 8) e as anônimas
    const semRetorno = await page({ survey: surveyId, status: "sem_retorno", limit: 100 });
    expect(semRetorno.total).toBe(9);
    expect(semRetorno.rows.every((r) => !r.replied_at)).toBe(true);
    expect((await page({ survey: anonId, status: "sem_retorno" })).total).toBe(0);
    // sem retorno + nota baixa: notas 1,2,3,5,6 (0 e 4 foram respondidas)
    const precisa = await page({ survey: surveyId, status: "sem_retorno_baixa", limit: 100 });
    expect(precisa.rows.map((r) => r.score).sort()).toEqual([1, 2, 3, 5, 6]);
    expect(precisa.total).toBe(5);
  });

  it("busca por nome ou comentário, sem diferenciar maiúsculas e minúsculas; combina com o filtro e a paginação", async () => {
    expect((await page({ survey: surveyId, search: "demorou" })).rows.map((r) => r.score)).toEqual([3]);
    expect((await page({ survey: surveyId, search: "  DEMOROU  " })).total).toBe(1);
    expect((await page({ survey: surveyId, search: "carla", limit: 5, offset: 5 })).total).toBe(12); // todas são da Carla
    expect((await page({ survey: surveyId, search: "carla", limit: 5, offset: 10 })).rows.length).toBe(2);
    expect((await page({ survey: surveyId, search: "demorou", status: "baixa" })).total).toBe(1);
    expect((await page({ survey: surveyId, search: "%" })).total).toBe(0); // % e _ são texto comum, não coringa
    expect((await page({ survey: surveyId, search: "nada disso existe" })).rows).toEqual([]);
  });

  it("dá o mesmo conjunto do feed antigo, na mesma ordem (sem o teto de 200)", async () => {
    const feed = ((await db.query("select survey_responses_feed($1, 100000) as f", [A.id])).rows[0].f as Array<{ id: string }>).map((r) => r.id);
    const got: string[] = [];
    for (let offset = 0; offset < feed.length; offset += 100) got.push(...(await page({ limit: 100, offset })).rows.map((r) => r.id));
    expect(new Set(got)).toEqual(new Set(feed));
    expect(got.length).toBe(feed.length);
    expect((await page()).total).toBe(feed.length);
  });

  it("empresa B não vê nada de A, nem o total, mesmo passando o client_id de A; quem não tem 'nps' também não", async () => {
    for (const args of [{}, { status: "baixa" }, { search: "carla" }, { survey: surveyId }]) {
      const r = await page(args, { user: B.owner });
      expect(r.total, JSON.stringify(args)).toBe(0);
      expect(r.rows).toEqual([]);
    }
    const sem = await page({}, { user: noAccess });
    expect(sem.total).toBe(0);
    expect(sem.rows).toEqual([]);
    const dono = await page({}, { user: A.owner });
    expect(dono.total).toBeGreaterThan(0);
  });
});
