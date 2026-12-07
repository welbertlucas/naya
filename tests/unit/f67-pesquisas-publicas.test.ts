// F67: respostas das pesquisas públicas, sem login: NPS (/pesquisa/<token>) e pesquisas (/p/<token>).
// Prova que tudo fica preso à empresa do convite ou da pesquisa (nunca ao formulário), uma resposta por convite,
// bloqueio de repetição na anônima, e que dado inválido, pesquisa fechada e pré-visualização não gravam nada.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin, form, landing, REDIRECT } from "../support/fake-admin";

const h = vi.hoisted(() => ({
  admin: null as unknown as ReturnType<typeof import("../support/fake-admin").fakeAdmin>,
  jar: new Map<string, string>(),
}));
vi.mock("next/navigation", () => ({ redirect: REDIRECT }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (k: string) => (h.jar.has(k) ? { value: h.jar.get(k) } : undefined), set: (k: string, v: string) => h.jar.set(k, v) }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin.db }));

const { submitSurvey } = await import("@/app/pesquisa/[token]/actions");
const { submitSurveyResponse } = await import("@/app/p/[token]/actions");

const T = (c: string) => c.repeat(64);
const inserted = (t: string) => h.admin.writes.filter((w) => w.table === t && w.op === "insert").map((w) => w.payload!);

beforeEach(() => {
  h.admin = fakeAdmin({ unique: { survey_responses: [["dedupe_key"]] } });
  h.jar = new Map();
});

describe("submitSurvey (NPS público)", () => {
  beforeEach(() => {
    h.admin.seed("nps_invites", { id: "inv-1", token: T("a"), client_id: "empresa-A", contact_id: "c-1", conversation_id: "conv-1", professional_id: "prof-1", channel: "whatsapp", answered_at: null, professionals: { name: "Joana" } });
    h.admin.seed("nps_touchpoints",
      { id: "tp-rec", client_id: "empresa-A", active: true, name: "Recepção", asks_professional: false },
      { id: "tp-pro", client_id: "empresa-A", active: true, name: "Professor", asks_professional: true },
      { id: "tp-off", client_id: "empresa-A", active: false, name: "Antigo", asks_professional: false },
      { id: "tp-B", client_id: "empresa-B", active: true, name: "Da outra empresa", asks_professional: false });
  });

  it("grava na empresa do convite, ignora empresa vinda do formulário e só usa os pontos ativos da própria empresa", async () => {
    const to = await landing(submitSurvey(form({ token: T("a"), score: "9", comment: `  ${"ó".repeat(1200)}  `, client_id: "empresa-B", "tp_tp-rec": "8", "tp_tp-pro": "10", "tp_tp-off": "1", "tp_tp-B": "2", "tp_tp-x": "5" })));
    expect(to).toBe(`/pesquisa/${T("a")}?enviado=1`);
    const [resp] = inserted("nps_responses");
    expect(resp).toMatchObject({ client_id: "empresa-A", contact_id: "c-1", conversation_id: "conv-1", professional_id: "prof-1", score: 9, channel: "whatsapp" });
    expect(String(resp.comment)).toHaveLength(1000);
    const rows = h.admin.rows("nps_answers");
    expect(rows.map((r) => [r.touchpoint_id, r.label, r.score, r.client_id])).toEqual([
      ["tp-rec", "Recepção", 8, "empresa-A"],
      ["tp-pro", "Joana", 10, "empresa-A"],
    ]);
    expect(h.admin.rows("nps_invites")[0].response_id).toBe(h.admin.rows("nps_responses")[0].id);
    expect(h.admin.rows("nps_invites")[0].answered_at).toEqual(expect.any(String));
  });

  it("só uma resposta por convite: a segunda volta como enviada e não grava", async () => {
    await landing(submitSurvey(form({ token: T("a"), score: "9" })));
    expect(await landing(submitSurvey(form({ token: T("a"), score: "0" })))).toContain("enviado=1");
    expect(h.admin.rows("nps_responses")).toHaveLength(1);
    expect(h.admin.rows("nps_responses")[0].score).toBe(9);
  });

  it("convite sem professor: a pergunta do professor é ignorada", async () => {
    Object.assign(h.admin.rows("nps_invites")[0], { professional_id: null, professionals: null });
    await landing(submitSurvey(form({ token: T("a"), score: "7", "tp_tp-pro": "10", "tp_tp-rec": "6" })));
    expect(h.admin.rows("nps_answers").map((r) => r.touchpoint_id)).toEqual(["tp-rec"]);
  });

  it("nota de ponto fora de 0 a 10 ou quebrada é descartada; a nota geral continua", async () => {
    await landing(submitSurvey(form({ token: T("a"), score: "10", "tp_tp-rec": "11", "tp_tp-pro": "7.5" })));
    expect(h.admin.rows("nps_responses")).toHaveLength(1);
    expect(h.admin.rows("nps_answers")).toEqual([]);
  });

  it.each([
    ["token malformado", { token: "abc", score: "9" }, "/"],
    ["token com letra fora do padrão", { token: "g".repeat(64), score: "9" }, "/"],
    ["nota acima de 10", { token: T("a"), score: "11" }, `/pesquisa/${"a".repeat(64)}`],
    ["nota negativa", { token: T("a"), score: "-1" }, `/pesquisa/${"a".repeat(64)}`],
    ["nota quebrada", { token: T("a"), score: "8.5" }, `/pesquisa/${"a".repeat(64)}`],
    ["sem nota (antes virava 0)", { token: T("a") }, `/pesquisa/${"a".repeat(64)}`],
    ["nota vazia (antes virava 0)", { token: T("a"), score: "" }, `/pesquisa/${"a".repeat(64)}`],
    ["convite inexistente", { token: T("b"), score: "9" }, `/pesquisa/${"b".repeat(64)}?enviado=1`],
  ])("%s: não grava nada", async (_n, fields, to) => {
    expect(await landing(submitSurvey(form(fields)))).toBe(to);
    expect(h.admin.writes).toEqual([]);
  });
});

describe("submitSurveyResponse (pesquisa pública)", () => {
  const Q = [
    { id: "q-nota", survey_id: "s-ident", type: "nps", text: "Nota", options: null, required: true },
    { id: "q-texto", survey_id: "s-ident", type: "texto_aberto", text: "Comentário", options: null, required: false },
  ];
  beforeEach(() => {
    h.admin.seed("surveys",
      { id: "s-ident", token: T("1"), mode: "identificada", client_id: "empresa-A", status: "ativa", expires_at: null, max_responses: null },
      { id: "s-anon", token: T("2"), mode: "anonima", client_id: "empresa-A", status: "ativa", expires_at: null, max_responses: null });
    h.admin.seed("survey_questions", ...Q, ...Q.map((q) => ({ ...q, id: `${q.id}-anon`, survey_id: "s-anon" })));
    h.admin.seed("survey_invites", { id: "si-1", token: T("3"), survey_id: "s-ident", answered_at: null, contact_id: "c-1", client_id: "empresa-A" });
    h.admin.seed("conversations",
      { id: "conv-B", client_id: "empresa-B", contact_id: "c-1", last_message_at: "2026-12-07T00:00:00Z" },
      { id: "conv-A", client_id: "empresa-A", contact_id: "c-1", last_message_at: "2026-12-01T00:00:00Z" });
  });
  const qsOf = (survey: string) => (survey === "s-anon" ? { nota: "q_q-nota-anon", texto: "q_q-texto-anon" } : { nota: "q_q-nota", texto: "q_q-texto" });

  it("convite identificado: grava na empresa da pesquisa, liga à conversa do contato na mesma empresa e fecha o convite", async () => {
    const k = qsOf("s-ident");
    const to = await landing(submitSurveyResponse(form({ token: T("3"), [k.nota]: "9", [k.texto]: "Ótimo", client_id: "empresa-B" })));
    expect(to).toBe(`/p/${T("3")}?enviado=1`);
    const [resp] = inserted("survey_responses");
    expect(resp).toMatchObject({ survey_id: "s-ident", client_id: "empresa-A", invite_id: "si-1", conversation_id: "conv-A" });
    expect(h.admin.rows("survey_answers").map((a) => [a.question_id, a.client_id])).toEqual([["q-nota", "empresa-A"], ["q-texto", "empresa-A"]]);
    expect(h.admin.rows("survey_invites")[0].answered_at).toEqual(expect.any(String));
  });

  it("convite já respondido: não grava de novo", async () => {
    const k = qsOf("s-ident");
    await landing(submitSurveyResponse(form({ token: T("3"), [k.nota]: "9" })));
    expect(await landing(submitSurveyResponse(form({ token: T("3"), [k.nota]: "1" })))).toContain("enviado=1");
    expect(h.admin.rows("survey_responses")).toHaveLength(1);
  });

  it("pré-visualização nunca grava", async () => {
    const k = qsOf("s-ident");
    expect(await landing(submitSurveyResponse(form({ token: T("3"), preview: "1", [k.nota]: "9" })))).toContain("preview=1");
    expect(h.admin.writes).toEqual([]);
  });

  it("endereço de pesquisa identificada sem convite não aceita resposta solta", async () => {
    expect(await landing(submitSurveyResponse(form({ token: T("1"), q_x: "9" })))).toBe("/");
    expect(h.admin.writes).toEqual([]);
  });

  it("anônima: uma resposta por navegador; outro navegador responde de novo", async () => {
    const k = qsOf("s-anon");
    await landing(submitSurveyResponse(form({ token: T("2"), [k.nota]: "8" })));
    const cookie = h.jar.get("naya_pesquisa");
    expect(cookie).toMatch(/^[a-f0-9-]{36}$/);
    expect(await landing(submitSurveyResponse(form({ token: T("2"), [k.nota]: "3" })))).toContain("enviado=1");
    expect(h.admin.rows("survey_responses")).toHaveLength(1);
    expect(h.admin.rows("survey_answers")).toHaveLength(1);
    expect(h.admin.rows("survey_responses")[0]).toMatchObject({ client_id: "empresa-A", survey_id: "s-anon" });
    expect(h.admin.rows("survey_responses")[0].dedupe_key).not.toContain(cookie!); // guarda só o resumo (hash), não o cookie
    h.jar = new Map();
    await landing(submitSurveyResponse(form({ token: T("2"), [k.nota]: "5" })));
    expect(h.admin.rows("survey_responses")).toHaveLength(2);
  });

  it.each([
    ["encerrada", { status: "encerrada" }],
    ["rascunho", { status: "rascunho" }],
    ["prazo vencido", { expires_at: new Date(Date.now() - 1000).toISOString() }],
    ["limite de respostas atingido", { max_responses: 0 }],
  ])("pesquisa %s: volta ao formulário sem gravar", async (_n, change) => {
    Object.assign(h.admin.rows("surveys").find((s) => s.id === "s-ident")!, change);
    const k = qsOf("s-ident");
    expect(await landing(submitSurveyResponse(form({ token: T("3"), [k.nota]: "9" })))).toBe(`/p/${T("3")}`);
    expect(h.admin.writes).toEqual([]);
  });

  it("pergunta obrigatória vazia ou nota inválida: volta sem gravar e sem fechar o convite", async () => {
    const k = qsOf("s-ident");
    expect(await landing(submitSurveyResponse(form({ token: T("3"), [k.texto]: "só texto" })))).toBe(`/p/${T("3")}`);
    expect(await landing(submitSurveyResponse(form({ token: T("3"), [k.nota]: "42" })))).toBe(`/p/${T("3")}`);
    expect(h.admin.writes).toEqual([]);
    expect(h.admin.rows("survey_invites")[0].answered_at).toBeNull();
  });

  it("token malformado ou desconhecido: não grava", async () => {
    expect(await landing(submitSurveyResponse(form({ token: "../x" })))).toBe("/");
    expect(await landing(submitSurveyResponse(form({ token: T("f") })))).toBe("/");
    expect(h.admin.writes).toEqual([]);
  });
});
