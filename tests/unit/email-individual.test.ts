// Envio individual de E-mail Marketing (sendIndividualEmail + a action), com banco e Resend simulados. O Resend é simulado
// POR BAIXO (pacote "resend"), então o sendEmail real roda e o modo teste (TEST_MODE_EMAIL) é o de sempre.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
process.env.NAYA_SECRET = "segredo-de-teste";
process.env.NEXT_PUBLIC_SITE_URL = "https://naya.test";
process.env.RESEND_API_KEY = "re_teste";
process.env.EMAIL_ALLOWED_FROM_DOMAINS = "naya.com.br";
process.env.EMAIL_SHARED_DOMAIN = "naya.com.br";

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const resendCalls: { payload: Row; opts?: Row }[] = [];
let resendResult: { data: { id: string } | null; error: { message: string } | null };

vi.mock("resend", () => ({
  Resend: class { emails = { send: async (payload: Row, opts?: Row) => { resendCalls.push({ payload, opts }); return resendResult; } }; },
}));
vi.mock("@/lib/brand-kit-data", () => ({ getBrand: async () => ({ colors: { primary: "#112233" }, logoUrl: null }) }));
vi.mock("@/lib/templates", () => ({
  contactVars: async (_c: string, ids: string[]) => new Map(ids.map((id): [string, Record<string, string> | undefined] => {
    const c = db.contacts.find((x) => x.id === id && x.client_id === _c);
    if (!c) return [id, undefined];
    return [id, { primeiro_nome: String(c.name).split(" ")[0], nome: String(c.name), empresa: "Studio Exemplo", cidade: "São Paulo", assistente: "Naya" }];
  })),
}));

// Banco simulado mínimo: filtros eq/is/gte, insert (com unique de request_id), update por id.
function from(table: string) {
  const rows = (db[table] ??= []);
  const filters: [string, unknown][] = [];
  let head = false, gte: [string, string] | null = null;
  const match = () => rows.filter((r) => filters.every(([k, v]) => r[k] === v) && (!gte || String(r[gte[0]] ?? "") >= gte[1]));
  const q: Record<string, unknown> = {};
  q.select = (_c: string, o?: { head?: boolean }) => { head = !!o?.head; return q; };
  q.eq = (k: string, v: unknown) => { filters.push([k, v]); return q; };
  q.is = (k: string, v: unknown) => { filters.push([k, v]); return q; };
  q.gte = (k: string, v: string) => { gte = [k, v]; return q; };
  q.order = () => q; q.limit = () => q;
  q.maybeSingle = async () => ({ data: match()[0] ?? null, error: null });
  q.then = (ok: (v: unknown) => unknown) => ok(head ? { count: match().length, data: null, error: null } : { data: match(), error: null });
  q.insert = (row: Row) => {
    const dup = table === "email_individual_sends" && rows.some((r) => r.client_id === row.client_id && r.request_id === row.request_id);
    const made = { id: `s${rows.length + 1}`, ...row };
    if (!dup) rows.push(made);
    const r = { data: dup ? null : made, error: dup ? { code: "23505" } : null };
    return { select: () => ({ single: async () => r }) };
  };
  q.update = (patch: Row) => ({ eq: async (_k: string, id: unknown) => { Object.assign(rows.find((r) => r.id === id) ?? {}, patch); return { error: null }; } });
  return q;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from }) }));

const { sendIndividualEmail, sendTestEmail, individualBlockMessage } = await import("@/lib/email-individual");

const REQ = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const input = (over: Record<string, unknown> = {}) => ({
  clientId: "emp1", contactId: CONTACT, templateId: "t1", subject: "Olá, {primeiro_nome}", body: "Novidade na {empresa}, {primeiro_nome}.",
  requestId: REQ, user: { id: "u1", name: "Juliana" }, ...over,
});
const sends = () => db.email_individual_sends;
const TEMPLATE = { id: "t1", client_id: "emp1", subject: "Assunto original", body: "Corpo original", button_label: "Agendar", button_url: "https://naya.test/agendar", active: true, archived_at: null };

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
  resendCalls.length = 0;
  resendResult = { data: { id: "re_1" }, error: null };
  process.env.TEST_MODE_EMAIL = "dono-do-teste@exemplo.com";
  delete process.env.VERCEL_ENV;
  db.clients = [{ id: "emp1", slug: "studio-exemplo", name: "Studio Exemplo", city: "São Paulo, SP", timezone: "America/Sao_Paulo" }];
  db.client_settings = [];
  db.client_email_settings = [{ client_id: "emp1", from_name: "Studio Exemplo", from_address: "studio-exemplo@naya.com.br", reply_to: null }];
  db.contacts = [{ id: CONTACT, client_id: "emp1", name: "Carla Mendes", email: "carla@exemplo.com", opted_out_at: null, email_opted_out_at: null, merged_into: null }];
  db.email_templates = [{ ...TEMPLATE }];
  db.automation_runs = [];
  db.email_individual_sends = [];
});

describe("Envio individual", () => {
  it("contato com e-mail: envia pelo Resend com o remetente da empresa, descadastro e variáveis do contato certo", async () => {
    expect(await sendIndividualEmail(input())).toEqual({ ok: true });
    expect(resendCalls).toHaveLength(1);
    const { payload, opts } = resendCalls[0];
    expect(payload.from).toBe("Studio Exemplo <studio-exemplo@naya.com.br>");
    expect(payload.subject).toContain("Olá, Carla");
    expect(String(payload.html)).toContain("Novidade na Studio Exemplo, Carla.");
    expect(String(payload.html)).toMatch(/https:\/\/naya\.test\/sair-email\/22222222-2222-4222-8222-222222222222\?t=[\w-]{32}/);
    expect(String(payload.html)).toContain("Agendar"); // botão do template
    expect((payload.headers as Row)["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(opts).toEqual({ idempotencyKey: "naya-ind-s1" });
  });

  it("assunto personalizado e conteúdo editado valem para o envio e o template original não muda", async () => {
    await sendIndividualEmail(input({ subject: "Assunto só meu", body: "Texto só deste envio para {nome}" }));
    expect(String(resendCalls[0].payload.subject)).toContain("Assunto só meu");
    expect(String(resendCalls[0].payload.html)).toContain("Texto só deste envio para Carla Mendes");
    expect(db.email_templates[0]).toEqual(TEMPLATE);
  });

  it("registra como envio individual: contato, destinatário, template, assunto, status, quem enviou e o id do Resend", async () => {
    await sendIndividualEmail(input());
    expect(sends()).toHaveLength(1);
    expect(sends()[0]).toMatchObject({
      client_id: "emp1", kind: "individual", contact_id: CONTACT, to_email: "carla@exemplo.com", template_id: "t1", subject: "Olá, Carla",
      status: "enviado", provider_id: "re_1", sent_by_name: "Juliana", sent_by_user: "u1",
    });
    expect(sends()[0].sent_at).toBeTruthy();
    expect(db.automation_runs).toHaveLength(0); // não vira campanha nem máquina
  });

  it("erro do Resend fica registrado (status falhou + motivo) e é devolvido à tela", async () => {
    resendResult = { data: null, error: { message: "domain not verified" } };
    const r = await sendIndividualEmail(input());
    expect(r).toMatchObject({ ok: false });
    expect(sends()[0]).toMatchObject({ status: "falhou", error: "domain not verified" });
  });

  it("PERMITE enviar mesmo que o contato tenha recebido E-mail Marketing de uma máquina há menos de 3 dias (a regra de 3 dias é só das máquinas)", async () => {
    db.automation_runs = [{ client_id: "emp1", contact_id: CONTACT, channel: "email", status: "enviado", sent_at: new Date(Date.now() - 3600000).toISOString() }];
    expect(await sendIndividualEmail(input())).toEqual({ ok: true });
    expect(resendCalls).toHaveLength(1);
  });
  it("PERMITE dois envios individuais seguidos ao mesmo contato (pedidos diferentes)", async () => {
    expect(await sendIndividualEmail(input())).toEqual({ ok: true });
    expect(await sendIndividualEmail(input({ requestId: "33333333-3333-4333-8333-333333333333" }))).toEqual({ ok: true });
    expect(resendCalls).toHaveLength(2);
  });
  it("modo teste: o e-mail vai para TEST_MODE_EMAIL, com o destinatário original só no assunto", async () => {
    await sendIndividualEmail(input());
    expect(resendCalls[0].payload.to).toBe("dono-do-teste@exemplo.com");
    expect(String(resendCalls[0].payload.subject)).toMatch(/^\[teste → Carla Mendes\]/);
  });
  it("modo teste sem destino: nada sai e o erro é registrado", async () => {
    delete process.env.TEST_MODE_EMAIL;
    const r = await sendIndividualEmail(input());
    expect(r).toMatchObject({ ok: false });
    expect(resendCalls).toHaveLength(0);
    expect(sends()[0].status).toBe("falhou");
  });
  it("produção sem variáveis de teste: vai para o endereço do contato", async () => {
    delete process.env.TEST_MODE_EMAIL;
    process.env.VERCEL_ENV = "production";
    await sendIndividualEmail(input());
    expect(resendCalls[0].payload.to).toBe("carla@exemplo.com");
  });
});

describe("Bloqueios (nada é enviado nem registrado)", () => {
  const blocked = async (over: Record<string, unknown>, text: RegExp) => {
    const before = sends().length;
    const r = await sendIndividualEmail(input(over));
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.error).toMatch(text);
    expect(resendCalls).toHaveLength(0);
    expect(sends()).toHaveLength(before);
  };
  it("contato sem e-mail", async () => {
    db.contacts[0].email = null;
    await blocked({}, /não possui um endereço de e-mail/);
  });
  it("contato descadastrado do e-mail marketing", async () => {
    db.contacts[0].email_opted_out_at = "2026-10-01T10:00:00Z";
    await blocked({}, /optou por não receber E-mail Marketing\. O envio está bloqueado/);
  });
  it("contato que digitou 'sair' no chat", async () => {
    db.contacts[0].opted_out_at = "2026-10-01T10:00:00Z";
    await blocked({}, /optou por não receber/);
  });
  it("contato de outra empresa", async () => {
    db.contacts[0].client_id = "emp2";
    await blocked({}, /Contato não encontrado/);
  });
  it("template desativado ou de outra empresa", async () => {
    db.email_templates[0].active = false;
    await blocked({}, /template/i);
    db.email_templates[0].active = true; db.email_templates[0].client_id = "emp2";
    await blocked({}, /template/i);
  });
  it("variável desconhecida ou sem valor", async () => {
    await blocked({ body: "Oi {servico}" }, /não está disponível/);
    await blocked({ body: "Oi {xyz}" }, /não está disponível/);
  });
  it("assunto ou conteúdo vazios, assunto com quebra de linha", async () => {
    await blocked({ subject: "  " }, /assunto/i);
    await blocked({ body: "" }, /conteúdo/i);
    await blocked({ subject: "a\nb" }, /uma linha/);
  });
  it("remetente da empresa não configurado", async () => {
    db.client_email_settings = [];
    await blocked({}, /remetente/i);
  });
  it("teto diário da empresa (somando máquinas e envios individuais)", async () => {
    db.automation_runs = Array.from({ length: 499 }, () => ({ client_id: "emp1", contact_id: "outro", channel: "email", status: "enviado", sent_at: new Date().toISOString() }));
    db.email_individual_sends = [{ id: "y", client_id: "emp1", kind: "individual", contact_id: "outro", status: "enviado", sent_at: new Date().toISOString(), request_id: "w" }];
    await blocked({}, /limite diário/);
  });
  it("pedido com ids inválidos", async () => {
    await blocked({ requestId: "abc" }, /inválido/);
    await blocked({ contactId: "../x" }, /inválido/);
  });
});

describe("Sem duplicar", () => {
  it("o mesmo pedido (clique duplo) não chega duas vezes ao Resend", async () => {
    const [a, b] = await Promise.all([sendIndividualEmail(input()), sendIndividualEmail(input())]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(resendCalls).toHaveLength(1);
    expect(sends()).toHaveLength(1);
  });
});

const TREQ = "44444444-4444-4444-8444-444444444444";
const tinput = (over: Record<string, unknown> = {}) => ({
  clientId: "emp1", to: "dono@suaempresa.com.br", referenceContactId: CONTACT as string | null, templateId: "t1" as string | null, subject: "Olá, {primeiro_nome}",
  body: "Novidade na {empresa}, {primeiro_nome}.", buttonLabel: "Agendar", buttonUrl: "https://naya.test/agendar", requestId: TREQ, user: { id: "u1", name: "Juliana" }, ...over,
});

describe("Enviar teste", () => {
  it("envia para o endereço informado (não para o contato de referência), com as variáveis do contato, assunto e HTML corretos", async () => {
    process.env.VERCEL_ENV = "production"; delete process.env.TEST_MODE_EMAIL; // sem desvio do modo teste, para ver o destino real
    expect(await sendTestEmail(tinput())).toEqual({ ok: true });
    const { payload, opts } = resendCalls[0];
    expect(payload.to).toBe("dono@suaempresa.com.br");
    expect(payload.from).toBe("Studio Exemplo <studio-exemplo@naya.com.br>");
    expect(payload.subject).toBe("[TESTE] Olá, Carla");
    expect(String(payload.html)).toContain("Novidade na Studio Exemplo, Carla.");
    expect(String(payload.html)).toContain("Agendar");
    expect(String(payload.html)).not.toMatch(/\{[a-z_]+\}/);
    expect(opts).toEqual({ idempotencyKey: "naya-teste-s1" });
  });
  it("o descadastro do teste não aponta para o contato de referência e não leva cabeçalho de clique único", async () => {
    await sendTestEmail(tinput());
    const { payload } = resendCalls[0];
    expect(String(payload.html)).not.toContain(CONTACT);
    expect(String(payload.html)).toContain("/sair-email/teste");
    expect(payload.headers).toBeUndefined();
  });
  it("sem contato de referência usa dados de exemplo", async () => {
    await sendTestEmail(tinput({ referenceContactId: null }));
    expect(String(resendCalls[0].payload.html)).toContain("Novidade na Studio Exemplo, Carla.");
  });
  it("registra como teste, sem contato, e não toca no contato, nas máquinas nem na frequência de marketing", async () => {
    const contactBefore = JSON.stringify(db.contacts);
    await sendTestEmail(tinput());
    expect(sends()).toHaveLength(1);
    expect(sends()[0]).toMatchObject({ kind: "teste", contact_id: null, subject: "Olá, Carla", to_email: "dono@suaempresa.com.br", template_id: "t1", status: "enviado", provider_id: "re_1", sent_by_name: "Juliana" });
    expect(db.automation_runs).toHaveLength(0);
    expect(JSON.stringify(db.contacts)).toBe(contactBefore);
    // a janela de 3 dias do contato não começou: o envio individual seguinte passa, e o teste não consumiu o teto de marketing
    expect(await sendIndividualEmail(input())).toEqual({ ok: true });
    expect(sends().filter((x) => x.kind === "individual")).toHaveLength(1);
  });
  it("teste não conta no teto diário de marketing", async () => {
    db.email_individual_sends = Array.from({ length: 19 }, (_, i) => ({ id: `t${i}`, client_id: "emp1", kind: "teste", contact_id: null, status: "enviado", created_at: new Date().toISOString(), sent_at: new Date().toISOString(), request_id: `q${i}` }));
    db.automation_runs = Array.from({ length: 499 }, () => ({ client_id: "emp1", contact_id: "outro", channel: "email", status: "enviado", sent_at: new Date().toISOString() }));
    expect(await sendIndividualEmail(input())).toEqual({ ok: true });
  });
  it("tem limite próprio de testes por dia", async () => {
    db.email_individual_sends = Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, client_id: "emp1", kind: "teste", contact_id: null, status: "enviado", created_at: new Date().toISOString(), request_id: `q${i}` }));
    const r = await sendTestEmail(tinput());
    expect(r).toMatchObject({ ok: false });
    expect(resendCalls).toHaveLength(0);
  });
  it("erro do Resend fica registrado no teste", async () => {
    resendResult = { data: null, error: { message: "domain not verified" } };
    expect(await sendTestEmail(tinput())).toMatchObject({ ok: false });
    expect(sends()[0]).toMatchObject({ kind: "teste", status: "falhou", error: "domain not verified" });
  });
  it("modo teste do ambiente continua valendo (TEST_MODE_EMAIL)", async () => {
    await sendTestEmail(tinput());
    expect(resendCalls[0].payload.to).toBe("dono-do-teste@exemplo.com");
  });
  it("clique duplo não envia duas vezes", async () => {
    const [a, b] = await Promise.all([sendTestEmail(tinput()), sendTestEmail(tinput())]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(resendCalls).toHaveLength(1);
  });
  const refused = async (over: Record<string, unknown>, text: RegExp) => {
    const r = await sendTestEmail(tinput(over));
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.error).toMatch(text);
    expect(resendCalls).toHaveLength(0);
  };
  it("recusa destinatário inválido, template ou contato de referência de outra empresa, variável sem valor, botão inválido e remetente ausente", async () => {
    await refused({ to: "isso-nao-e-email" }, /e-mail válido/);
    await refused({ to: "a@b.com, c@d.com" }, /e-mail válido/);
    db.email_templates[0].client_id = "emp2";
    await refused({}, /Template não encontrado/);
    db.email_templates[0].client_id = "emp1";
    db.contacts[0].client_id = "emp2";
    await refused({}, /referência não encontrado/);
    db.contacts[0].client_id = "emp1";
    await refused({ body: "Oi {servico}" }, /não está disponível/);
    await refused({ buttonUrl: "http://inseguro.com" }, /botão/i);
    await refused({ buttonUrl: "" }, /botão/i);
    db.client_email_settings = [];
    await refused({}, /remetente/i);
  });
  it("Resend não configurado: nada é enviado nem registrado", async () => {
    const key = process.env.RESEND_API_KEY; delete process.env.RESEND_API_KEY;
    try { await refused({}, /Serviço de e-mail ainda não ligado/); expect(sends()).toHaveLength(0); } finally { process.env.RESEND_API_KEY = key; }
  });
  it("o teste não ignora descadastro: o destinatário é o e-mail digitado, então nenhum contato é alvo; o individual continua barrando descadastrados", async () => {
    db.contacts[0].email_opted_out_at = "2026-10-01T10:00:00Z";
    expect(await sendTestEmail(tinput())).toEqual({ ok: true });
    expect((await sendIndividualEmail(input())).ok).toBe(false);
  });
});

describe("Mensagens da tela", () => {
  it("traduz os motivos da regra existente sem inventar outra", () => {
    expect(individualBlockMessage("Contato sem e-mail.")).toMatch(/não possui um endereço de e-mail/);
    expect(individualBlockMessage("Contato descadastrado do e-mail marketing.")).toMatch(/optou por não receber E-mail Marketing/);
    expect(individualBlockMessage("E-mail do contato é inválido.")).toBe("E-mail do contato é inválido.");
  });
});
