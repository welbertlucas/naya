// Questionários: isolamento entre empresas, permissões (modelos × respostas), versionamento imutável, aceite separado e imutável,
// pendências, e garantia de que nada disso chega ao Cérebro/IA.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonRows, openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
let manager: string; // só 'questionarios' (modelos e envios)
let reader: string; // 'questionarios' + 'questionarios_respostas'
let qA: string, v1A: string, qB: string;
let respA: string;

async function member(c: Company, name: string, perms: string[]) {
  const id = randomUUID();
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${name}-${id.slice(0, 6)}@teste.naya`]);
  const role = String((await db.query("insert into roles (client_id, name, perms) values ($1, $2, $3) returning id", [c.id, `Perfil ${name}-${id.slice(0, 4)}`, perms])).rows[0].id);
  await db.query("insert into members (client_id, user_id, role_id, name) values ($1, $2, $3, $4)", [c.id, id, role, name]);
  return id;
}
const questions = JSON.stringify([{ key: "p1", type: "sim_nao", text: "Tem dor no peito?", options: [], required: true }, { key: "p2", type: "texto_curto", text: "Medicamentos?", options: [], required: false }]);

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "QA");
  B = await company(db, "QB");
  manager = await member(A, "gestor", ["questionarios"]);
  reader = await member(A, "leitor", ["questionarios", "questionarios_respostas"]);
  qA = String((await db.query("insert into questionnaires (client_id, name, required, sensitivity) values ($1, 'PAR-Q', true, 'saude') returning id", [A.id])).rows[0].id);
  qB = String((await db.query("insert into questionnaires (client_id, name) values ($1, 'Ficha da B') returning id", [B.id])).rows[0].id);
  v1A = String((await db.query("insert into questionnaire_versions (questionnaire_id, client_id, title, questions, acceptance_required, acceptance_text) values ($1, $2, 'PAR-Q', $3, true, 'Declaro que sou eu.') returning id", [qA, A.id, questions])).rows[0].id);
  await db.query("insert into questionnaire_versions (questionnaire_id, client_id, title, questions) values ($1, $2, 'Ficha', $3)", [qB, B.id, questions]);
}, 60000);
afterAll(async () => db?.close());

async function publish(user: string, q: string) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
    await db.query("set local role authenticated");
    const r = await db.query("select publish_questionnaire_draft($1) as v", [q]);
    await db.query("reset role");
    await db.query("commit");
    return r.rows[0].v as number;
  } catch (e) { await db.query("rollback"); throw e; }
}

describe("permissões", () => {
  it("quem tem 'questionarios' lê os modelos da própria empresa; a recepção e a outra empresa não", async () => {
    const ids = async (user: string) => (await db.as({ user }, "select id from questionnaires")).rows.map((r) => r.id);
    expect(await ids(manager)).toEqual(expect.arrayContaining([qA, A.ids.questionnaire])); // os da própria empresa (o do teste e o do exemplo)
    expect(await ids(manager)).not.toContain(qB); expect(await ids(manager)).not.toContain(B.ids.questionnaire);
    expect(await ids(A.owner)).toContain(qA);
    expect((await db.as({ user: A.reception }, "select id from questionnaires")).rows).toHaveLength(0);
    expect((await db.as({ user: B.owner }, "select id from questionnaires where id = $1", [qA])).rows).toHaveLength(0);
    expect(await anonRows(db.as("anon", "select id from questionnaires"))).toHaveLength(0);
  });
  it("a outra empresa não altera, apaga nem cria modelo/versão na A", async () => {
    expect((await db.as({ user: B.owner }, "update questionnaires set name = 'hack' where id = $1 returning id", [qA])).rows).toHaveLength(0);
    expect((await db.as({ user: B.owner }, "delete from questionnaires where id = $1 returning id", [qA])).rows).toHaveLength(0);
    await rejects(db.as({ user: B.owner }, "insert into questionnaires (client_id, name) values ($1, 'invasor')", [A.id]));
    await rejects(db.as({ user: B.owner }, "insert into questionnaire_versions (questionnaire_id, client_id, title) values ($1, $2, 'x')", [qA, A.id]));
    await rejects(db.as({ user: B.owner }, "select publish_questionnaire_draft($1)", [qA]));
  });
  it("não dá para mover um modelo ou uma versão para outra empresa", async () => {
    await rejects(db.as({ user: A.owner }, "update questionnaires set client_id = $1 where id = $2", [B.id, qA]));
    await rejects(db.as({ user: A.owner }, "update questionnaire_versions set client_id = $1 where id = $2", [B.id, v1A]));
  });
});

describe("versionamento", () => {
  it("publicar numera, congela e define a versão atual", async () => {
    expect(await publish(manager, qA)).toBe(1);
    const q = (await db.query("select current_version_id from questionnaires where id = $1", [qA])).rows[0];
    expect(q.current_version_id).toBe(v1A);
    const v = (await db.query("select status, version, published_at is not null as pub from questionnaire_versions where id = $1", [v1A])).rows[0];
    expect(v).toEqual({ status: "publicada", version: 1, pub: true });
  });
  it("versão publicada é imutável, até para o servidor (perguntas, texto de aceite, número)", async () => {
    await rejects(db.query("update questionnaire_versions set questions = '[]' where id = $1", [v1A]));
    await rejects(db.query("update questionnaire_versions set acceptance_text = 'outro texto' where id = $1", [v1A]));
    await rejects(db.query("update questionnaire_versions set version = 9 where id = $1", [v1A]));
    expect((await db.as({ user: A.owner }, "update questionnaire_versions set title = 'x' where id = $1 returning id", [v1A])).rows).toHaveLength(0); // a sessão nem enxerga versão publicada para editar
    expect((await db.as({ user: A.owner }, "delete from questionnaire_versions where id = $1 returning id", [v1A])).rows).toHaveLength(0); // sem policy de apagar versão publicada
  });
  it("só existe um rascunho por questionário; publicar de novo cria a versão 2 e a 1 continua igual", async () => {
    const draft = String((await db.query("insert into questionnaire_versions (questionnaire_id, client_id, title, questions) values ($1, $2, 'PAR-Q v2', $3) returning id", [qA, A.id, questions])).rows[0].id);
    await rejects(db.query("insert into questionnaire_versions (questionnaire_id, client_id, title) values ($1, $2, 'segundo rascunho')", [qA, A.id]));
    expect(await publish(reader, qA)).toBe(2);
    expect((await db.query("select current_version_id from questionnaires where id = $1", [qA])).rows[0].current_version_id).toBe(draft);
    const v1 = (await db.query("select title, version, acceptance_text from questionnaire_versions where id = $1", [v1A])).rows[0];
    expect(v1).toEqual({ title: "PAR-Q", version: 1, acceptance_text: "Declaro que sou eu." });
  });
  it("publicar sem rascunho ou sem perguntas é recusado", async () => {
    await rejects(publish(manager, qA)); // não há rascunho
    const d = String((await db.query("insert into questionnaire_versions (questionnaire_id, client_id, title, questions) values ($1, $2, 'vazia', '[]') returning id", [qA, A.id])).rows[0].id);
    await rejects(publish(manager, qA)); // sem perguntas
    await db.query("delete from questionnaire_versions where id = $1", [d]);
  });
  it("o rascunho pode ser editado e apagado pela sessão; só com a permissão", async () => {
    const d = String((await db.query("insert into questionnaire_versions (questionnaire_id, client_id, title) values ($1, $2, 'rascunho') returning id", [qA, A.id])).rows[0].id);
    expect((await db.as({ user: A.reception }, "update questionnaire_versions set title = 'x' where id = $1 returning id", [d])).rows).toHaveLength(0);
    await db.query("begin");
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: manager, role: "authenticated" })]);
    await db.query("set local role authenticated");
    const upd = await db.query("update questionnaire_versions set title = 'editado' where id = $1 returning title", [d]);
    await db.query("rollback");
    expect(upd.rows[0].title).toBe("editado");
    await db.query("delete from questionnaire_versions where id = $1", [d]);
  });
});

describe("respostas e aceite: acesso, imutabilidade e vínculo com a versão exata", () => {
  beforeAll(async () => {
    const contact = A.ids.contact;
    respA = String((await db.query("insert into questionnaire_responses (client_id, questionnaire_id, version_id, contact_id) values ($1, $2, $3, $4) returning id", [A.id, qA, v1A, contact])).rows[0].id);
    await db.query("insert into questionnaire_answers (response_id, client_id, question_key, value) values ($1, $2, 'p1', '{\"bool\":true}')", [respA, A.id]);
    await db.query("insert into questionnaire_acceptances (client_id, response_id, contact_id, questionnaire_id, version_id, acceptance_text, acceptance_text_sha256, ip, user_agent) values ($1, $2, $3, $4, $5, 'Declaro que sou eu.', $6, '203.0.113.7', 'Teste/1.0')",
      [A.id, respA, contact, qA, v1A, "a".repeat(64)]);
  });
  it("respostas, valores e aceites exigem a permissão SEPARADA 'questionarios_respostas'", async () => {
    for (const t of ["questionnaire_responses", "questionnaire_answers", "questionnaire_acceptances"]) {
      expect((await db.as({ user: reader }, `select id from ${t}`)).rows).toHaveLength(2); // a do exemplo e a do teste, ambas da empresa A
      expect((await db.as({ user: A.owner }, `select id from ${t}`)).rows).toHaveLength(2);
      expect((await db.as({ user: manager }, `select id from ${t}`)).rows).toHaveLength(0); // gerencia modelos, mas não vê respostas
      expect((await db.as({ user: A.reception }, `select id from ${t}`)).rows).toHaveLength(0);
      expect((await db.as({ user: B.owner }, `select id from ${t} where client_id = $1`, [A.id])).rows).toHaveLength(0); // a B só vê o que é dela
      expect(await anonRows(db.as("anon", `select id from ${t}`))).toHaveLength(0);
    }
  });
  it("ninguém altera ou apaga respostas/aceites pelo painel (nem o dono)", async () => {
    for (const t of ["questionnaire_responses", "questionnaire_answers", "questionnaire_acceptances"]) {
      expect((await db.as({ user: A.owner }, `delete from ${t} returning id`)).rows).toHaveLength(0);
      await rejects(db.as({ user: A.owner }, `insert into ${t} (client_id) values ($1)`, [A.id]));
    }
  });
  it("registros imutáveis: nem o servidor consegue editar resposta, valor ou aceite", async () => {
    await rejects(db.query("update questionnaire_answers set value = '{\"bool\":false}' where response_id = $1", [respA]));
    await rejects(db.query("update questionnaire_responses set respondent_name = 'outra' where id = $1", [respA]));
    await rejects(db.query("update questionnaire_acceptances set acceptance_text = 'trocado' where response_id = $1", [respA]));
    await rejects(db.query("update questionnaire_acceptances set ip = '1.1.1.1' where response_id = $1", [respA]));
  });
  it("o aceite guarda o texto exato, data, IP e dispositivo, separado da resposta; assinatura fica vazia", async () => {
    const a = (await db.query("select acceptance_text, ip, user_agent, accepted_at is not null as quando, signature_provider, signature_ref, method, version_id from questionnaire_acceptances where response_id = $1", [respA])).rows[0];
    expect(a).toMatchObject({ acceptance_text: "Declaro que sou eu.", ip: "203.0.113.7", user_agent: "Teste/1.0", quando: true, signature_provider: null, signature_ref: null, method: "checkbox", version_id: v1A });
  });
  it("uma resposta dada na v1 continua ligada à v1 depois de a v2 existir", async () => {
    const r = (await db.query("select r.version_id, v.version, v.questions from questionnaire_responses r join questionnaire_versions v on v.id = r.version_id where r.id = $1", [respA])).rows[0];
    expect(r.version_id).toBe(v1A); expect(r.version).toBe(1);
    expect(JSON.stringify(r.questions)).toContain("Tem dor no peito?");
  });
  it("não se apaga um modelo que já tem respostas (nem o servidor)", async () => {
    await rejects(db.query("delete from questionnaires where id = $1", [qA]));
  });
  it("contato com resposta ou aceite não pode ser apagado (a exclusão a pedido do titular será uma operação própria e auditada)", async () => {
    await rejects(db.query("delete from contacts where id = $1", [A.ids.contact]));
    await rejects(db.as({ user: A.owner }, "delete from contacts where id = $1", [A.ids.contact]));
    // contato sem nenhuma resposta continua podendo ser apagado, e leva junto os envios dele
    const c = String((await db.query("insert into contacts (client_id, name) values ($1, 'Sem resposta') returning id", [A.id])).rows[0].id);
    await db.query("insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id) values ($1, $2, $3, $4)", [A.id, qA, v1A, c]);
    await db.query("delete from contacts where id = $1", [c]);
    expect(Number((await db.query("select count(*)::int as n from questionnaire_assignments where contact_id = $1", [c])).rows[0].n)).toBe(0);
  });
  it("apagar o envio (atribuição) não apaga a resposta: ela só perde a ligação com o envio", async () => {
    const c = String((await db.query("insert into contacts (client_id, name) values ($1, 'Com envio') returning id", [A.id])).rows[0].id);
    const asg = String((await db.query("insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id, status) values ($1, $2, $3, $4, 'respondido') returning id", [A.id, qA, v1A, c])).rows[0].id);
    const r = String((await db.query("insert into questionnaire_responses (client_id, questionnaire_id, version_id, assignment_id, contact_id) values ($1, $2, $3, $4, $5) returning id", [A.id, qA, v1A, asg, c])).rows[0].id);
    await db.query("delete from questionnaire_assignments where id = $1", [asg]);
    expect((await db.query("select assignment_id, contact_id from questionnaire_responses where id = $1", [r])).rows[0]).toEqual({ assignment_id: null, contact_id: c });
    await rejects(db.query("update questionnaire_responses set contact_id = $1 where id = $2", [A.ids.contact, r])); // a resposta não troca de dono
  });
});

describe("identidade e atribuição: questionário não é origem do contato", () => {
  it("não existe link público do questionário nem cópia da identidade na resposta", async () => {
    const cols = async (t: string) => (await db.query("select column_name from information_schema.columns where table_name = $1", [t])).rows.map((r) => r.column_name as string);
    expect(await cols("questionnaires")).not.toContain("token");
    const resp = await cols("questionnaire_responses");
    expect(resp).toEqual(expect.arrayContaining(["contact_id", "version_id", "assignment_id"]));
    for (const c of ["respondent_name", "respondent_phone", "respondent_email", "name", "phone", "email"]) expect(resp).not.toContain(c);
  });
  it("a resposta e o aceite sempre têm contato; a atribuição sempre tem contato e versão", async () => {
    await rejects(db.query("insert into questionnaire_responses (client_id, questionnaire_id, version_id) values ($1, $2, $3)", [A.id, qA, v1A]));
    await rejects(db.query("insert into questionnaire_assignments (client_id, questionnaire_id, contact_id) values ($1, $2, $3)", [A.id, qA, A.ids.contact]));
    await rejects(db.query("insert into questionnaire_assignments (client_id, questionnaire_id, version_id) values ($1, $2, $3)", [A.id, qA, v1A]));
  });
  it("uma empresa não liga contato, versão ou questionário de outra (atribuição e resposta)", async () => {
    await rejects(db.query("insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id) values ($1, $2, $3, $4)", [A.id, qA, v1A, B.ids.contact]));
    await rejects(db.query("insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id) values ($1, $2, $3, $4)", [A.id, qA, B.ids.questionnaireVersion, A.ids.contact]));
    await rejects(db.query("insert into questionnaire_responses (client_id, questionnaire_id, version_id, contact_id) values ($1, $2, $3, $4)", [A.id, qA, v1A, B.ids.contact]));
  });
  it("só uma atribuição aberta por contato e questionário; depois de respondida, abre-se outra; 'expirado' existe para o futuro", async () => {
    const c = String((await db.query("insert into contacts (client_id, name) values ($1, 'Aberta') returning id", [A.id])).rows[0].id);
    const ins = (status: string) => db.query("insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id, status) values ($1, $2, $3, $4, $5) returning id", [A.id, qA, v1A, c, status]);
    await ins("pendente");
    await rejects(ins("enviado")); // já há uma aberta
    await db.query("update questionnaire_assignments set status = 'respondido' where contact_id = $1", [c]);
    await ins("enviado"); // pode abrir outra
    await db.query("update questionnaire_assignments set status = 'expirado', expires_at = now() where contact_id = $1 and status = 'enviado'", [c]);
    await ins("pendente");
    await rejects(ins("inventado"));
  });
  it("o link individual é único e longo, e o canal de envio é restrito", async () => {
    const t = (await db.query("select token from questionnaire_assignments where contact_id = $1", [A.ids.contact])).rows[0].token as string;
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    await rejects(db.query("update questionnaire_assignments set sent_channel = 'pombo' where contact_id = $1", [A.ids.contact]));
  });
});

describe("a versão enviada é imutável para aquele envio", () => {
  let v2: string;
  beforeAll(async () => {
    v2 = String((await db.query("select current_version_id as v from questionnaires where id = $1", [qA])).rows[0].v);
  });
  const novo = async (name: string) => {
    const c = String((await db.query("insert into contacts (client_id, name) values ($1, $2) returning id", [A.id, name])).rows[0].id);
    const a = String((await db.query("insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id) values ($1, $2, $3, $4) returning id", [A.id, qA, v1A, c])).rows[0].id);
    return { c, a };
  };
  it("um envio que nunca saiu da Naya (pendente, sem envio e sem link copiado) pode passar para outra versão", async () => {
    const { a } = await novo("Nunca enviado");
    await db.query("update questionnaire_assignments set version_id = $1 where id = $2", [v2, a]);
    expect((await db.query("select version_id from questionnaire_assignments where id = $1", [a])).rows[0].version_id).toBe(v2);
  });
  it("depois de enviado, com o link copiado, respondido ou em qualquer outro estado, a versão do envio não muda (nem pelo servidor)", async () => {
    for (const set of ["status = 'enviado', sent_at = now(), sent_channel = 'whatsapp'", "link_copied_at = now()", "status = 'respondido'", "status = 'cancelado'"]) {
      const { a } = await novo(`Trava ${set.slice(0, 12)}`);
      await db.query(`update questionnaire_assignments set ${set} where id = $1`, [a]);
      await rejects(db.query("update questionnaire_assignments set version_id = $1 where id = $2", [v2, a]));
      expect((await db.query("select version_id from questionnaire_assignments where id = $1", [a])).rows[0].version_id).toBe(v1A);
    }
  });
  it("um envio nunca muda de contato nem de questionário", async () => {
    const { a } = await novo("Fixo");
    await rejects(db.query("update questionnaire_assignments set contact_id = $1 where id = $2", [A.ids.contact, a]));
    await rejects(db.query("update questionnaire_assignments set questionnaire_id = $1 where id = $2", [A.ids.questionnaire, a]));
  });
  it("a versão nova vai em um novo envio, e o anterior fica ligado a ele (superseded_by) com a versão antiga intacta", async () => {
    const { c, a } = await novo("Recebeu a v1");
    await db.query("update questionnaire_assignments set status = 'enviado', sent_at = now(), sent_channel = 'email' where id = $1", [a]);
    await db.query("update questionnaire_assignments set status = 'cancelado' where id = $1", [a]);
    const b = String((await db.query("insert into questionnaire_assignments (client_id, questionnaire_id, version_id, contact_id) values ($1, $2, $3, $4) returning id", [A.id, qA, v2, c])).rows[0].id);
    await db.query("update questionnaire_assignments set superseded_by = $1 where id = $2", [b, a]);
    const rows = (await db.query("select id, version_id, status, superseded_by from questionnaire_assignments where contact_id = $1 order by created_at", [c])).rows;
    expect(rows).toEqual([{ id: a, version_id: v1A, status: "cancelado", superseded_by: b }, { id: b, version_id: v2, status: "pendente", superseded_by: null }]);
  });
  it("copiar o link não é envio: só existe 'whatsapp' e 'email' como canal de envio", async () => {
    const { a } = await novo("Canal");
    await rejects(db.query("update questionnaire_assignments set sent_channel = 'link' where id = $1", [a]));
    await db.query("update questionnaire_assignments set sent_channel = 'whatsapp' where id = $1", [a]);
  });
});

describe("contatos com histórico protegido", () => {
  const call = async (user: string | null, contact: string) => {
    await db.query("begin");
    try {
      if (user) { await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]); await db.query("set local role authenticated"); }
      return (await db.query("select contact_has_protected_history($1) as p", [contact])).rows[0].p as boolean;
    } finally { await db.query("rollback"); }
  };
  it("é verdadeiro para quem tem resposta ou aceite, e falso para os demais", async () => {
    expect(await call(null, A.ids.contact)).toBe(true);
    const c = String((await db.query("insert into contacts (client_id, name) values ($1, 'Livre') returning id", [A.id])).rows[0].id);
    expect(await call(null, c)).toBe(false);
  });
  it("só o servidor consulta (usuários do painel não chamam a função)", async () => {
    await rejects(call(A.owner, A.ids.contact));
  });
});

describe("pendências (questionário obrigatório)", () => {
  async function pend(user: string, q: string) {
    await db.query("begin");
    try {
      await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
      await db.query("set local role authenticated");
      const r = await db.query("select create_required_pendencies($1, 'Teste') as n", [q]);
      await db.query("reset role");
      await db.query("commit");
      return r.rows[0].n as number;
    } catch (e) { await db.query("rollback"); throw e; }
  }
  it("gera pendência só para quem ainda não respondeu e não tem pendência aberta; repetir não duplica", async () => {
    await db.query("insert into contacts (client_id, name, phone) values ($1, 'Outro', '5561922220000')", [A.id]);
    const elegiveis = Number((await db.query(`select count(*)::int as n from contacts c where c.client_id = $1
      and not exists (select 1 from questionnaire_responses r where r.questionnaire_id = $2 and r.contact_id = c.id)
      and not exists (select 1 from questionnaire_assignments a where a.questionnaire_id = $2 and a.contact_id = c.id and a.status in ('pendente', 'enviado'))`, [A.id, qA])).rows[0].n);
    expect(elegiveis).toBeGreaterThan(0);
    const n1 = await pend(manager, qA);
    expect(n1).toBe(elegiveis);
    expect(await pend(manager, qA)).toBe(0);
    const o = (await db.query("select status, origin, version_id from questionnaire_assignments where questionnaire_id = $1 and origin = 'obrigatorio' limit 1", [qA])).rows[0];
    expect(o).toMatchObject({ status: "pendente", origin: "obrigatorio" });
    const cur = (await db.query("select current_version_id from questionnaires where id = $1", [qA])).rows[0].current_version_id;
    expect(o.version_id).toBe(cur); // a pendência já nasce presa à versão publicada atual
  });
  it("não gera pendência de questionário não obrigatório, de outra empresa, nem sem permissão", async () => {
    await db.query("update questionnaires set required = false where id = $1", [qB]);
    await rejects(pend(B.owner, qB)); // não obrigatório
    await rejects(pend(B.owner, qA)); // outra empresa
    await rejects(pend(A.reception, qA)); // sem permissão
  });
  it("envios: só quem tem 'questionarios' vê; a outra empresa não", async () => {
    expect(Number((await db.as({ user: manager }, "select count(*)::int as n from questionnaire_assignments")).rows[0].n)).toBeGreaterThan(0);
    expect((await db.as({ user: A.reception }, "select id from questionnaire_assignments")).rows).toHaveLength(0);
    expect((await db.as({ user: B.owner }, "select id from questionnaire_assignments where questionnaire_id = $1", [qA])).rows).toHaveLength(0);
    expect((await db.as({ user: B.owner }, "select id from questionnaire_assignments")).rows).toHaveLength(1); // só o envio de exemplo da própria B
  });
});

describe("Questionários ficam fora do Cérebro e da IA", () => {
  it("nenhuma função do banco ligada ao Cérebro, à busca, ao aprendizado ou às métricas usa tabelas de questionário", async () => {
    const r = await db.query("select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) ilike '%questionnaire%' order by 1");
    const names = r.rows.map((x) => x.proname as string);
    // só as funções do próprio módulo (e a consulta de proteção + a fusão segura de cadastros, que arquiva quem tem histórico protegido + a exclusão de contato, que apaga as respostas dele) conhecem as tabelas de questionário
    expect(names.sort()).toEqual(["contact_has_protected_history", "contact_merge_scan", "create_required_pendencies", "delete_contact", "merge_contacts_core", "publish_questionnaire_draft", "questionnaire_assignment_guard", "questionnaire_immutable", "questionnaire_version_guard"]);
  });
  it("as tabelas do Cérebro não têm nenhuma ligação com as de questionário", async () => {
    const r = await db.query(`select conrelid::regclass::text as tabela, confrelid::regclass::text as destino from pg_constraint
      where contype = 'f' and (conrelid::regclass::text like 'brain_%' and confrelid::regclass::text like 'questionnaire%' or conrelid::regclass::text like 'questionnaire%' and confrelid::regclass::text like 'brain_%')`);
    expect(r.rows).toEqual([]);
  });
});
