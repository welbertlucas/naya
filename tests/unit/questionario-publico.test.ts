// Link individual do questionário: o que é aceito, o que é recusado e o que fica gravado. O link NUNCA cria contato; a resposta fica
// ligada ao contato da atribuição e à versão exata dela; o envio é de uso único.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, inserts, memClient, resetDb, type Row } from "./_memdb";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => memClient }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["x-forwarded-for", "203.0.113.9, 10.0.0.1"], ["user-agent", "Navegador/1.0"]]) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));

const { submitQuestionnaire } = await import("@/app/q/[token]/actions");
const { acceptanceHash } = await import("@/lib/questionnaire-rules");

const ATOKEN = "b".repeat(64);
const questions = [
  { key: "p1", type: "sim_nao", text: "Tem dor no peito?", description: "", options: [], required: true },
  { key: "p2", type: "texto_curto", text: "Medicamentos?", description: "", options: [], required: false },
];
function seed(over: { qStatus?: string; acceptance?: boolean; assignment?: Row } = {}) {
  resetDb(); for (const k of Object.keys(inserts)) delete inserts[k];
  db.questionnaires = [{ id: "q1", client_id: "c1", status: over.qStatus ?? "ativo", current_version_id: "v2" }];
  db.questionnaire_versions = [
    { id: "v1", questionnaire_id: "q1", status: "publicada", questions: [{ ...questions[0] }], acceptance_required: false, acceptance_text: null },
    { id: "v2", questionnaire_id: "q1", status: "publicada", questions, acceptance_required: over.acceptance ?? true, acceptance_text: "Declaro que sou eu." },
    { id: "outra", questionnaire_id: "q-de-outro", status: "publicada", questions, acceptance_required: false, acceptance_text: null },
  ];
  db.contacts = [{ id: "ct1", client_id: "c1", name: "Carla", phone: "5561999990000", email: "carla@x.com" }, { id: "ct2", client_id: "c1", name: "Outra Pessoa", phone: "5561911111111", email: null }];
  db.questionnaire_assignments = [{ id: "a1", client_id: "c1", questionnaire_id: "q1", version_id: "v2", contact_id: "ct1", status: "enviado", expires_at: null, token: ATOKEN, ...over.assignment }];
  db.questionnaire_responses = []; db.questionnaire_answers = []; db.questionnaire_acceptances = [];
}
const form = (fields: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) (Array.isArray(v) ? v : [v]).forEach((x) => f.append(k, x)); return f; };
const submit = async (f: FormData) => { try { await submitQuestionnaire(f); return "sem redirect"; } catch (e) { return (e as Error).message; } };
const ok = { token: ATOKEN, version_id: "v2", q_p1: "nao", q_p2: "nenhum", aceite: "on" };
const sent = `REDIRECT:/q/${ATOKEN}?enviado=1`;

beforeEach(() => seed());

describe("o link é sempre individual", () => {
  it("código que não é de nenhuma atribuição (inclusive o de um questionário) não grava nada nem cria contato", async () => {
    expect(await submit(form({ ...ok, token: "xyz" }))).toBe("REDIRECT:/");
    expect(await submit(form({ ...ok, token: "c".repeat(64) }))).toBe("REDIRECT:/");
    expect(db.questionnaire_responses).toHaveLength(0);
    expect(inserts.contacts ?? 0).toBe(0);
  });
  it("nunca cria contato, mesmo que o formulário traga nome e telefone novos", async () => {
    expect(await submit(form({ ...ok, respondent_name: "Alguém Novo", respondent_phone: "61 90000-0000" }))).toBe(sent);
    expect(db.contacts).toHaveLength(2);
    expect(inserts.contacts ?? 0).toBe(0);
  });
  it("a resposta fica ligada ao contato da atribuição (e a nenhum outro)", async () => {
    await submit(form(ok));
    expect(db.questionnaire_responses).toHaveLength(1);
    expect(db.questionnaire_responses[0]).toMatchObject({ contact_id: "ct1", assignment_id: "a1", client_id: "c1", questionnaire_id: "q1" });
    expect(db.questionnaire_responses[0]).not.toHaveProperty("respondent_name"); // identidade não é copiada para o questionário
    expect(db.questionnaire_acceptances[0]).toMatchObject({ contact_id: "ct1" });
    expect(JSON.stringify(db.questionnaire_responses)).not.toContain("ct2");
  });
  it("um contato diferente não consegue gravar pela atribuição de outro: não existe campo de contato no formulário", async () => {
    await submit(form({ ...ok, contact_id: "ct2" }));
    expect(db.questionnaire_responses[0].contact_id).toBe("ct1");
  });
});

describe("recusas", () => {
  it("questionário arquivado, atribuição cancelada, expirada ou com prazo vencido: nada é gravado", async () => {
    seed({ qStatus: "arquivado" }); expect(await submit(form(ok))).toBe(`REDIRECT:/q/${ATOKEN}`);
    seed({ assignment: { status: "cancelado" } }); expect(await submit(form(ok))).toBe(`REDIRECT:/q/${ATOKEN}`);
    seed({ assignment: { status: "expirado" } }); expect(await submit(form(ok))).toBe(`REDIRECT:/q/${ATOKEN}`);
    seed({ assignment: { expires_at: "2020-01-01T00:00:00Z" } }); expect(await submit(form(ok))).toBe(`REDIRECT:/q/${ATOKEN}`);
    expect(db.questionnaire_responses).toHaveLength(0);
  });
  it("a versão do formulário precisa ser a da atribuição (formulário velho ou adulterado é recusado)", async () => {
    expect(await submit(form({ ...ok, version_id: "v1" }))).toBe(`REDIRECT:/q/${ATOKEN}?erro=falha`);
    expect(await submit(form({ ...ok, version_id: "outra" }))).toBe(`REDIRECT:/q/${ATOKEN}?erro=falha`);
    expect(db.questionnaire_responses).toHaveLength(0);
  });
  it("pergunta obrigatória vazia, valor inválido e aceite não marcado são recusados", async () => {
    expect(await submit(form({ ...ok, q_p1: "" }))).toBe(`REDIRECT:/q/${ATOKEN}?erro=dados`);
    expect(await submit(form({ ...ok, q_p1: "talvez" }))).toBe(`REDIRECT:/q/${ATOKEN}?erro=dados`);
    expect(await submit(form({ ...ok, aceite: "" }))).toBe(`REDIRECT:/q/${ATOKEN}?erro=aceite`);
    expect(db.questionnaire_responses).toHaveLength(0);
    expect((db.questionnaire_assignments[0] as Row).status).toBe("enviado"); // a pendência continua aberta
  });
  it("robô (campo escondido preenchido) não grava nada; enchente é freada", async () => {
    expect(await submit(form({ ...ok, website: "http://spam" }))).toBe(sent);
    expect(db.questionnaire_responses).toHaveLength(0);
    db.questionnaire_responses = Array.from({ length: 60 }, (_, i) => ({ id: `r${i}`, questionnaire_id: "q1", created_at: new Date().toISOString() }));
    expect(await submit(form(ok))).toBe(`REDIRECT:/q/${ATOKEN}?erro=limite`);
  });
});

describe("o que é gravado", () => {
  it("resposta na versão da atribuição, valores por pergunta e aceite à parte (texto exato, hash, IP, dispositivo)", async () => {
    expect(await submit(form(ok))).toBe(sent);
    expect(db.questionnaire_responses[0]).toMatchObject({ version_id: "v2" });
    expect(db.questionnaire_answers.map((a) => [a.question_key, a.value])).toEqual([["p1", { bool: false }], ["p2", { text: "nenhum" }]]);
    expect(db.questionnaire_acceptances[0]).toMatchObject({
      version_id: "v2", acceptance_text: "Declaro que sou eu.", acceptance_text_sha256: acceptanceHash("Declaro que sou eu."), ip: "203.0.113.9", user_agent: "Navegador/1.0",
    });
    expect(JSON.stringify(db.questionnaire_acceptances[0])).not.toContain("nenhum");
  });
  it("atribuição presa à versão antiga continua respondendo a versão antiga, mesmo com a nova já publicada", async () => {
    seed({ acceptance: true, assignment: { version_id: "v1" } });
    expect(await submit(form({ token: ATOKEN, version_id: "v1", q_p1: "sim" }))).toBe(sent);
    expect(db.questionnaire_responses[0].version_id).toBe("v1");
    expect(db.questionnaire_acceptances).toHaveLength(0); // a v1 não pedia aceite
  });
  it("uso único: conclui a atribuição, liga a resposta e não aceita uma segunda", async () => {
    await submit(form(ok));
    expect(db.questionnaire_assignments[0]).toMatchObject({ status: "respondido", response_id: db.questionnaire_responses[0].id });
    expect(await submit(form(ok))).toBe(`REDIRECT:/q/${ATOKEN}`);
    expect(db.questionnaire_responses).toHaveLength(1);
  });
});
