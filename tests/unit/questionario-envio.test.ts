// Envio de questionário a um contato existente. Os dois caminhos (da ficha do contato e da tela do questionário) usam o MESMO núcleo:
// contato + questionário + canal. Nunca cria contato; respeita o modo teste (que fica nos canais); o link é individual.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, inserts, memClient, resetDb } from "./_memdb";
vi.mock("server-only", () => ({}));
const { sendQuestionnaire } = await import("@/lib/questionnaire-send");
type Deps = Parameters<typeof sendQuestionnaire>[0];

const calls: { whatsapp: string[]; email: { to: string; subject: string; text: string }[] } = { whatsapp: [], email: [] };
let waOk = true, mailOk = true;
let sender = { own: true, address: "contato@empresa.com" };
const deps = (over: Partial<Deps> = {}): Deps => ({
  db: memClient as unknown as Deps["db"], clientId: "c1", clientName: "Studio Exemplo", siteUrl: "https://naya.test/", who: "Dona",
  hasWhatsapp: async (id) => id === "ct1",
  sendWhatsapp: async (id, text) => { calls.whatsapp.push(`${id}|${text}`); return waOk ? { ok: true } : { ok: false, error: "canal recusou" }; },
  sendEmail: async (to, _n, subject, _h, text) => { calls.email.push({ to, subject, text }); return mailOk ? { ok: true, from: sender } : { ok: false, error: "falhou" }; },
  ...over,
});
beforeEach(() => {
  resetDb(); for (const k of Object.keys(inserts)) delete inserts[k]; calls.whatsapp = []; calls.email = []; waOk = true; mailOk = true; sender = { own: true, address: "contato@empresa.com" };
  db.questionnaires = [{ id: "q1", client_id: "c1", name: "PAR-Q", status: "ativo", current_version_id: "v2" }, { id: "q-off", client_id: "c1", name: "Velho", status: "arquivado", current_version_id: "v9" }];
  db.contacts = [
    { id: "ct1", client_id: "c1", name: "João Silva", email: "joao@x.com", opted_out_at: null },
    { id: "ct2", client_id: "c1", name: "Maria", email: null, opted_out_at: null },
    { id: "ct3", client_id: "c1", name: "Pediu Silêncio", email: "p@x.com", opted_out_at: "2026-01-01" },
    { id: "ct-outra-empresa", client_id: "c2", name: "Intrusa", email: "i@x.com", opted_out_at: null },
  ];
  db.questionnaire_assignments = [];
  db.questionnaire_versions = [{ id: "v1", version: 1 }, { id: "v2", version: 2 }, { id: "v3", version: 3 }];
});
const base = { contactIds: ["ct1"], questionnaireId: "q1" };

describe("os dois caminhos chegam ao mesmo resultado", () => {
  it("contato → questionário → canal  e  questionário → contato → canal são a mesma chamada", async () => {
    const aPartirDoContato = await sendQuestionnaire(deps(), { contactIds: ["ct1"], questionnaireId: "q1", via: "link" });
    resetDb(); db.questionnaires = [{ id: "q1", client_id: "c1", name: "PAR-Q", status: "ativo", current_version_id: "v2" }]; db.contacts = [{ id: "ct1", client_id: "c1", name: "João Silva", email: "joao@x.com", opted_out_at: null }]; db.questionnaire_assignments = [];
    const aPartirDoQuestionario = await sendQuestionnaire(deps(), { contactIds: ["ct1"], questionnaireId: "q1", via: "link" });
    expect(aPartirDoContato.ok && aPartirDoQuestionario.ok).toBe(true);
    expect(db.questionnaire_assignments[0]).toMatchObject({ contact_id: "ct1", questionnaire_id: "q1", version_id: "v2" });
  });
  it("as duas telas chamam a mesma ação do servidor (código)", () => {
    const text = readFileSync("src/components/send-questionnaire.tsx", "utf8");
    expect((text.match(/sendQuestionnaireAction\(/g) ?? []).length).toBe(1);
    expect(text).toContain("export function SendFromContact"); expect(text).toContain("export function SendFromQuestionnaire");
  });
});

describe("atribuição: contato + questionário + versão", () => {
  it("copiar link: cria a atribuição presa à versão atual, devolve o link individual e NÃO muda o estado (continua Pendente)", async () => {
    const r = await sendQuestionnaire(deps(), { ...base, via: "link" });
    expect(r).toMatchObject({ ok: true });
    const a = db.questionnaire_assignments[0];
    expect(a).toMatchObject({ client_id: "c1", questionnaire_id: "q1", version_id: "v2", contact_id: "ct1", status: "pendente", origin: "manual", created_by_name: "Dona" });
    expect(a.sent_at).toBeUndefined(); expect(a.sent_channel).toBeUndefined();
    expect(a.link_copied_at).toBeTruthy(); // só o histórico de que foi copiado
    expect(r.ok && r.link).toBe(`https://naya.test/q/${a.token}`);
    expect(String(a.token)).toHaveLength(64);
  });
  it("WhatsApp ou e-mail enviados com sucesso → Enviado; link copiado → Pendente", async () => {
    await sendQuestionnaire(deps(), { ...base, via: "link" });
    expect(db.questionnaire_assignments[0].status).toBe("pendente");
    await sendQuestionnaire(deps(), { ...base, via: "whatsapp" });
    expect(db.questionnaire_assignments).toHaveLength(1);
    expect(db.questionnaire_assignments[0]).toMatchObject({ status: "enviado", sent_channel: "whatsapp" });
  });
  it("já respondido: um novo envio abre uma nova atribuição (a anterior fica no histórico)", async () => {
    await sendQuestionnaire(deps(), { ...base, via: "link" });
    (db.questionnaire_assignments[0] as Record<string, unknown>).status = "respondido";
    await sendQuestionnaire(deps(), { ...base, via: "link" });
    expect(db.questionnaire_assignments).toHaveLength(2);
  });
});

describe("versão enviada é imutável para aquele envio", () => {
  const newVersion = () => { (db.questionnaires[0] as Record<string, unknown>).current_version_id = "v3"; };
  it("reenviar a MESMA versão reaproveita o envio e o link (lembrete)", async () => {
    await sendQuestionnaire(deps(), { ...base, via: "whatsapp" });
    const token = db.questionnaire_assignments[0].token;
    await sendQuestionnaire(deps(), { ...base, via: "whatsapp" });
    expect(db.questionnaire_assignments).toHaveLength(1);
    expect(db.questionnaire_assignments[0]).toMatchObject({ token, version_id: "v2" });
  });
  it("saiu versão nova e o envio já foi ENTREGUE: não muda de versão; abre um novo envio e o anterior fica no histórico", async () => {
    await sendQuestionnaire(deps(), { ...base, via: "whatsapp" }); // entregou a v2
    const old = db.questionnaire_assignments[0];
    newVersion();
    const r = await sendQuestionnaire(deps(), { ...base, via: "whatsapp" });
    expect(db.questionnaire_assignments).toHaveLength(2);
    expect(old).toMatchObject({ version_id: "v2", status: "cancelado", sent_channel: "whatsapp" }); // continua sendo a v2, e fica registrado que foi enviado
    const novo = db.questionnaire_assignments[1];
    expect(novo).toMatchObject({ version_id: "v3", status: "enviado", contact_id: "ct1" });
    expect(novo.token).not.toBe(old.token);
    expect(old.superseded_by).toBe(novo.id);
    expect(r.ok && r.message).toMatch(/versão 2/); expect(r.ok && r.message).toMatch(/versão 3/); expect(r.ok && r.message).toMatch(/link anterior/);
  });
  it("o link já COPIADO também conta como entregue: não é reapontado para a versão nova", async () => {
    await sendQuestionnaire(deps(), { ...base, via: "link" });
    const old = db.questionnaire_assignments[0];
    newVersion();
    await sendQuestionnaire(deps(), { ...base, via: "link" });
    expect(old).toMatchObject({ version_id: "v2", status: "cancelado" });
    expect(db.questionnaire_assignments[1]).toMatchObject({ version_id: "v3" });
  });
  it("só um envio que nunca saiu da Naya (nem foi copiado) pode ir para a versão atual", async () => {
    db.questionnaire_assignments = [{ id: "pend", client_id: "c1", questionnaire_id: "q1", version_id: "v1", contact_id: "ct1", status: "pendente", token: "p".repeat(64) }];
    await sendQuestionnaire(deps(), { ...base, via: "link" });
    expect(db.questionnaire_assignments).toHaveLength(1);
    expect(db.questionnaire_assignments[0]).toMatchObject({ id: "pend", version_id: "v2" });
  });
  it("dá para responder 'qual versão o cliente recebeu' e, depois, 'qual respondeu': cada envio guarda a sua", async () => {
    await sendQuestionnaire(deps(), { ...base, via: "email" });
    newVersion();
    await sendQuestionnaire(deps(), { ...base, via: "email" });
    expect(db.questionnaire_assignments.map((a) => [a.version_id, a.status])).toEqual([["v2", "cancelado"], ["v3", "enviado"]]);
  });
});

describe("canais", () => {
  it("WhatsApp: envia pelo canal da Naya com o link individual (e só então marca como enviado)", async () => {
    const r = await sendQuestionnaire(deps(), { ...base, via: "whatsapp" });
    expect(r.ok).toBe(true);
    expect(calls.whatsapp).toHaveLength(1);
    expect(calls.whatsapp[0]).toContain("Olá, João!"); expect(calls.whatsapp[0]).toContain(`/q/${db.questionnaire_assignments[0].token}`);
    expect(db.questionnaire_assignments[0]).toMatchObject({ status: "enviado", sent_channel: "whatsapp" });
  });
  it("WhatsApp recusado (ex.: modo teste bloqueia): não marca enviado, avisa o motivo e entrega o link para copiar", async () => {
    waOk = false;
    const r = await sendQuestionnaire(deps(), { ...base, via: "whatsapp" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/canal recusou/); expect(!r.ok && r.link).toContain("/q/");
    expect(db.questionnaire_assignments[0].status).toBe("pendente");
  });
  it("E-mail: usa o e-mail do cadastro, sem pedir nada de novo; falha deixa a pendência aberta", async () => {
    expect((await sendQuestionnaire(deps(), { ...base, via: "email" })).ok).toBe(true);
    expect(calls.email[0].to).toBe("joao@x.com"); expect(calls.email[0].text).toContain("/q/");
    expect(calls.email[0].subject).toContain("Studio Exemplo");
    expect(JSON.stringify((await sendQuestionnaire(deps(), { ...base, via: "email" })))).toContain("de contato@empresa.com"); // diz de onde saiu
    expect(db.questionnaire_assignments[0]).toMatchObject({ status: "enviado", sent_channel: "email" });
    resetDb(); db.questionnaires = [{ id: "q1", client_id: "c1", name: "PAR-Q", status: "ativo", current_version_id: "v2" }]; db.contacts = [{ id: "ct1", client_id: "c1", name: "João", email: "joao@x.com", opted_out_at: null }]; db.questionnaire_assignments = [];
    mailOk = false;
    const r = await sendQuestionnaire(deps(), { ...base, via: "email" });
    expect(r.ok).toBe(false); expect(db.questionnaire_assignments[0].status).toBe("pendente");
  });
  it("remetente padrão da Naya: a resposta avisa que NÃO é o domínio da empresa", async () => {
    sender = { own: false, address: "onboarding@resend.dev" };
    const r = await sendQuestionnaire(deps(), { ...base, via: "email" });
    expect(r.ok && r.message).toMatch(/remetente padrão da Naya/); expect(r.ok && r.message).toMatch(/não é o domínio da empresa/); expect(r.ok && r.message).toContain("onboarding@resend.dev");
  });
  it("contato sem e-mail, sem WhatsApp ou que pediu para não receber: o canal é recusado (copiar link continua valendo)", async () => {
    expect((await sendQuestionnaire(deps(), { contactIds: ["ct2"], questionnaireId: "q1", via: "email" })).ok).toBe(false);
    expect((await sendQuestionnaire(deps(), { contactIds: ["ct2"], questionnaireId: "q1", via: "whatsapp" })).ok).toBe(false);
    expect((await sendQuestionnaire(deps(), { contactIds: ["ct3"], questionnaireId: "q1", via: "email" })).ok).toBe(false);
    expect(calls.email).toHaveLength(0); expect(calls.whatsapp).toHaveLength(0);
    expect((await sendQuestionnaire(deps(), { contactIds: ["ct3"], questionnaireId: "q1", via: "link" })).ok).toBe(true);
  });
});

describe("regras de segurança do envio", () => {
  it("nunca cria contato (só atribuições)", async () => {
    await sendQuestionnaire(deps(), { ...base, via: "link" });
    await sendQuestionnaire(deps(), { contactIds: ["contato-que-nao-existe"], questionnaireId: "q1", via: "link" });
    expect(inserts.contacts ?? 0).toBe(0); expect(db.contacts).toHaveLength(4);
  });
  it("contato de outra empresa, questionário arquivado ou inexistente e canal inválido são recusados", async () => {
    expect((await sendQuestionnaire(deps(), { contactIds: ["ct-outra-empresa"], questionnaireId: "q1", via: "link" })).ok).toBe(false);
    expect((await sendQuestionnaire(deps(), { ...base, questionnaireId: "q-off", via: "link" })).ok).toBe(false);
    expect((await sendQuestionnaire(deps(), { ...base, questionnaireId: "nao-existe", via: "link" })).ok).toBe(false);
    expect((await sendQuestionnaire(deps(), { ...base, via: "pombo-correio" })).ok).toBe(false);
    expect((await sendQuestionnaire(deps(), { contactIds: [], questionnaireId: "q1", via: "link" })).ok).toBe(false);
    expect(db.questionnaire_assignments).toHaveLength(0);
  });
  it("hoje só um destinatário por envio (a ação já aceita uma lista, para o envio em massa futuro, mas processa o primeiro)", async () => {
    await sendQuestionnaire(deps(), { contactIds: ["ct1", "ct2", "ct3"], questionnaireId: "q1", via: "link" });
    expect(db.questionnaire_assignments.map((a) => a.contact_id)).toEqual(["ct1"]);
  });
});
