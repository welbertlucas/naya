// Motor do E-mail Marketing (processEmailMarketing), com banco e Resend simulados: tudo é reconferido NA HORA do envio
// (máquina, template, remetente, descadastro, filtros, silêncio, teto, frequência, variáveis) e o e-mail sai com o
// remetente da empresa, o descadastro assinado e sem nenhuma variável crua.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
process.env.NAYA_SECRET = "segredo-de-teste";
process.env.NEXT_PUBLIC_SITE_URL = "https://naya.test";
process.env.RESEND_API_KEY = "re_teste";
process.env.EMAIL_ALLOWED_FROM_DOMAINS = "naya.com.br,proprio.com.br";
process.env.EMAIL_SHARED_DOMAIN = "naya.com.br";

type Filters = Record<string, unknown>;
type Cfg = {
  machine: Record<string, unknown> | null;
  template: Record<string, unknown> | null;
  sender: Record<string, unknown> | null;
  contact: Record<string, unknown> | null;
  stillInAudience: boolean;
  quiet: boolean;
  sentToday: number;
  contactSentToday: number;
  appointment: Record<string, unknown> | null;
  lastSameMachine: string | null;
  lastAnyMarketing: string | null;
  vars: Record<string, string>;
  runs: Record<string, unknown>[];
  replied?: boolean; // 'parar quando': o contato escreveu depois do evento
  stopError?: "conversas" | "mensagens"; // 'parar quando': a leitura dessa tabela falha
  sendResult: { ok: true; id: string } | { ok: false; error: string; quota?: "daily" | "monthly" };
};
let cfg: Cfg;
const updates: { id: unknown; patch: Record<string, unknown> }[] = [];
const sent: { to: string; subject: string; html: string; opts: Record<string, unknown> }[] = [];
const claimed = { n: 0 };

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const resolve = (table: string, f: Filters): unknown => {
      switch (table) {
        case "automations": return cfg.machine;
        case "email_templates": return cfg.template;
        case "client_email_settings": return cfg.sender;
        case "contacts": return cfg.contact;
        case "contact_crm": return cfg.stillInAudience ? { id: "c1" } : null;
        case "clients": return { slug: "studio-exemplo", name: "Studio Exemplo", city: "São Paulo, SP", timezone: "America/Sao_Paulo" };
        case "client_settings": return { quiet_start: cfg.quiet ? "00:00" : "03:00", quiet_end: cfg.quiet ? "23:59" : "03:01" };
        case "brand_kits": return null;
        case "messages": return f["in:conversation_id"] && cfg.replied ? { id: 1 } : null;
        case "appointments": return cfg.appointment;
        case "automation_runs": return f.automation_id
          ? (cfg.lastSameMachine ? { sent_at: cfg.lastSameMachine } : null)
          : (cfg.lastAnyMarketing ? { sent_at: cfg.lastAnyMarketing } : null);
        default: return null;
      }
    };
    const chain = (table: string, head = false) => {
      const f: Filters = {};
      const c: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "gt", "gte", "neq", "is"]) c[m] = () => c;
      c.in = (k: string, v: unknown) => { f[`in:${k}`] = v; return c; };
      c.eq = (k: string, v: unknown) => { f[k] = v; return c; };
      c.maybeSingle = async () => (table === "messages" && f["in:conversation_id"] && cfg.stopError === "mensagens" ? { data: null, error: { message: "falha de leitura" } } : { data: resolve(table, f), error: null });
      c.then = (ok: (v: unknown) => unknown) => table === "conversations" ? ok({ data: [{ id: "conv1" }], error: cfg.stopError === "conversas" ? { message: "falha de leitura" } : null }) : ok(head ? { count: f.contact_id ? cfg.contactSentToday : cfg.sentToday, data: null, error: null } : { data: null, error: null });
      return c;
    };
    return {
      from: (table: string) => ({
        select: (_cols: string, opts?: { head?: boolean }) => chain(table, !!opts?.head),
        update: (patch: Record<string, unknown>) => ({ eq: async (_k: string, id: unknown) => { if (table === "automation_runs") updates.push({ id, patch }); return { data: null, error: null }; } }),
      }),
      // Entrega o lote uma vez; no segundo pedido a fila já está vazia.
      rpc: async () => ({ data: claimed.n++ === 0 ? cfg.runs : [], error: null }),
    };
  },
}));
vi.mock("@/lib/radar", () => ({ applyConditions: (q: unknown) => q, describeConditions: () => "", SMART_LISTS: [], listRows: async () => [], countList: async () => 0 }));
vi.mock("@/lib/brand-kit-data", () => ({ getBrand: async () => ({ colors: { primary: "#112233" }, logoUrl: null }) }));
vi.mock("@/lib/templates", () => ({ contactVars: async () => new Map([["c1", cfg.vars]]) }));
vi.mock("@/lib/email", () => ({
  sendEmail: async (to: string, subject: string, html: string, opts: Record<string, unknown>) => { sent.push({ to, subject, html, opts }); return cfg.sendResult; },
}));

const { processEmailMarketing, startDueExecutions, emailServiceProblem, senderProblem, senderPolicy } = await import("@/lib/email-marketing");

const run = (id = "r1") => ({ id, client_id: "emp1", automation_id: "maq1", contact_id: "c1", event_key: "exec1", created_at: "2026-10-01T10:00:00Z" });
const base = (over: Partial<Cfg> = {}): Cfg => ({
  machine: { kind: "email_marketing", active: true, archived_at: null, email_template_id: "t1", audience: {}, min_interval_days: 30 },
  template: { subject: "Oi {primeiro_nome}!", body: "Novidade na {empresa}, {primeiro_nome}.", button_label: "Agendar", button_url: "https://naya.test/agendar", active: true, archived_at: null },
  sender: { from_name: "Studio Exemplo", from_address: "studio-exemplo@naya.com.br", reply_to: "dona@studio.com.br" },
  contact: { id: "c1", name: "Carla", email: "carla@exemplo.com", opted_out_at: null, email_opted_out_at: null, created_at: "2026-01-01T00:00:00Z" },
  stillInAudience: true, quiet: false, sentToday: 0, contactSentToday: 0, appointment: null, lastSameMachine: null, lastAnyMarketing: null,
  vars: { primeiro_nome: "Carla", empresa: "Studio Exemplo" }, runs: [run()], sendResult: { ok: true, id: "re_123" }, ...over,
});
const go = async (over: Partial<Cfg> = {}) => { cfg = base(over); return processEmailMarketing(5000); };
const patch = (id = "r1") => updates.filter((u) => u.id === id).at(-1)?.patch;

beforeEach(() => { updates.length = 0; sent.length = 0; claimed.n = 0; });

describe("Envio bem-sucedido", () => {
  it("manda com o remetente da empresa, descadastro assinado e sem variável crua", async () => {
    const r = await go();
    expect(r).toMatchObject({ processed: 1, sent: 1 });
    expect(patch()).toMatchObject({ status: "enviado", provider_id: "re_123" });
    const m = sent[0];
    expect(m.to).toBe("carla@exemplo.com");
    expect(m.subject).toBe("Oi Carla!");
    expect(m.html).not.toMatch(/\{[a-z_]+\}/);
    expect(m.html).toContain("Novidade na Studio Exemplo, Carla.");
    expect(m.html).toMatch(/https:\/\/naya\.test\/sair-email\/c1\?t=[\w-]{32}/);
    expect(m.html).toContain("#112233");
    expect(m.opts).toMatchObject({ from: "Studio Exemplo <studio-exemplo@naya.com.br>", replyTo: "dona@studio.com.br", idempotencyKey: "naya-mkt-r1" });
    expect((m.opts.headers as Record<string, string>)["List-Unsubscribe"]).toMatch(/^<https:\/\/naya\.test\/api\/email\/descadastro\?c=c1&t=/);
    expect((m.opts.headers as Record<string, string>)["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });
});

describe("Nunca envia quando a regra barra (pulado, com motivo)", () => {
  it.each([
    ["máquina desligada", { machine: { kind: "email_marketing", active: false, archived_at: null, email_template_id: "t1", audience: {}, min_interval_days: 30 } }, /desligada/],
    ["máquina arquivada", { machine: { kind: "email_marketing", active: false, archived_at: "2026-10-01", email_template_id: "t1", audience: {}, min_interval_days: 30 } }, /arquivada/],
    ["template desativado", { template: { subject: "x", body: "y", button_label: null, button_url: null, active: false, archived_at: null } }, /Template desativado/],
    ["template arquivado", { template: { subject: "x", body: "y", button_label: null, button_url: null, active: false, archived_at: "2026-10-01" } }, /Template desativado/],
    ["descadastrado do e-mail", { contact: { id: "c1", name: "C", email: "c@x.com", opted_out_at: null, email_opted_out_at: "2026-10-01", created_at: "2026-01-01" } }, /descadastrado/i],
    ["'sair' do chat", { contact: { id: "c1", name: "C", email: "c@x.com", opted_out_at: "2026-10-01", email_opted_out_at: null, created_at: "2026-01-01" } }, /sair/],
    ["sem e-mail", { contact: { id: "c1", name: "C", email: null, opted_out_at: null, email_opted_out_at: null, created_at: "2026-01-01" } }, /sem e-mail/i],
    ["contato fora do público agora", { stillInAudience: false }, /público/],
    ["já recebeu esta máquina há pouco", { lastSameMachine: new Date(Date.now() - 5 * 86400000).toISOString() }, /30 dias/],
    ["recebeu outro marketing há pouco", { lastAnyMarketing: new Date(Date.now() - 3600000).toISOString() }, /outro e-mail/],
    ["variável sem valor", { vars: { empresa: "Studio" } }, /informação que não existe/],
  ] as [string, Partial<Cfg>, RegExp][])("%s", async (_n, over, reason) => {
    const r = await go(over);
    expect(r.skipped).toBe(1);
    expect(sent).toHaveLength(0);
    expect(patch()).toMatchObject({ status: "pulado" });
    expect(String(patch()?.reason)).toMatch(reason);
  });
  it("máquina que não é de e-mail marketing falha sem enviar", async () => {
    const r = await go({ machine: { kind: "lembrete", active: true, archived_at: null, email_template_id: null, audience: {}, min_interval_days: null } });
    expect(r.failed).toBe(1);
    expect(sent).toHaveLength(0);
  });
});

describe("Remetente e limites", () => {
  it("sem remetente configurado, falha com o motivo (não envia)", async () => {
    const r = await go({ sender: null });
    expect(r.failed).toBe(1);
    expect(patch()).toMatchObject({ status: "falhou" });
    expect(String(patch()?.reason)).toMatch(/remetente/i);
    expect(sent).toHaveLength(0);
  });
  it("domínio do remetente fora da lista do Resend falha", async () => {
    const r = await go({ sender: { from_name: "X", from_address: "oi@outrodominio.com", reply_to: null } });
    expect(r.failed).toBe(1);
    expect(String(patch()?.reason)).toMatch(/domínio/i);
    expect(sent).toHaveLength(0);
  });
  it("domínio compartilhado: endereço de OUTRA empresa é barrado no envio, mesmo que esteja salvo", async () => {
    const r = await go({ sender: { from_name: "X", from_address: "outra-empresa@naya.com.br", reply_to: null } });
    expect(r.failed).toBe(1);
    expect(String(patch()?.reason)).toMatch(/studio-exemplo@naya\.com\.br/);
    expect(sent).toHaveLength(0);
  });
  it("domínio próprio verificado: endereço livre", async () => {
    const r = await go({ sender: { from_name: "X", from_address: "ola@proprio.com.br", reply_to: null } });
    expect(r.sent).toBe(1);
    expect(sent[0].opts.from).toBe("X <ola@proprio.com.br>");
  });
  it("silêncio global e teto diário adiam (voltam para a fila), não pulam", async () => {
    const q = await go({ quiet: true });
    expect(q.postponed).toBe(1);
    expect(patch()).toMatchObject({ status: "agendado", claimed_at: null });
    expect(sent).toHaveLength(0);
    claimed.n = 0; updates.length = 0;
    const cap = await go({ sentToday: 500 });
    expect(cap.postponed).toBe(1);
    expect(patch()).toMatchObject({ status: "agendado" });
    expect(new Date(String(patch()?.due_at)).getTime()).toBeGreaterThan(Date.now());
    expect(sent).toHaveLength(0);
  });
});

describe("Erros do Resend", () => {
  it("erro permanente vira 'falhou' com o motivo", async () => {
    const r = await go({ sendResult: { ok: false, error: "The domain is not verified" } });
    expect(r.failed).toBe(1);
    expect(patch()).toMatchObject({ status: "falhou", reason: "The domain is not verified" });
  });
  it("limite de chamadas do Resend volta para a fila", async () => {
    const r = await go({ sendResult: { ok: false, error: "Too many requests. rate_limit_exceeded" } });
    expect(r.postponed).toBe(1);
    expect(patch()).toMatchObject({ status: "agendado", claimed_at: null });
  });
});

describe("Cota global do Resend (F21)", () => {
  it("cota diária esgotada: volta para a fila para o dia seguinte, sem contar tentativa nem falhar", async () => {
    const r = await go({ sendResult: { ok: false, error: "limite", quota: "daily" }, runs: [{ ...run(), attempts: 2 }] });
    expect(r).toMatchObject({ postponed: 1, failed: 0 });
    expect(patch()).toMatchObject({ status: "agendado", claimed_at: null });
    expect(patch()?.attempts).toBeUndefined();
  });
  it("cota mensal esgotada: adia para o mês seguinte", async () => {
    const r = await go({ sendResult: { ok: false, error: "limite", quota: "monthly" } });
    expect(r.postponed).toBe(1);
    expect(new Date(String(patch()?.due_at)).getUTCDate()).toBe(1);
  });
});

describe("Erro temporário do Resend: nova tentativa com teto", () => {
  const limit = { ok: false as const, error: "Too many requests. rate_limit_exceeded" };
  it("1ª e 2ª falha temporária: registra a tentativa e volta para a fila (a chave de idempotência é a mesma)", async () => {
    await go({ sendResult: limit });
    expect(updates.filter((u) => u.id === "r1").map((u) => u.patch)).toEqual(expect.arrayContaining([expect.objectContaining({ attempts: 1, last_error: expect.stringContaining("Too many requests") })]));
    expect(patch()).toMatchObject({ status: "agendado", claimed_at: null });
    expect(sent[0].opts.idempotencyKey).toBe("naya-mkt-r1");
    updates.length = 0; sent.length = 0; claimed.n = 0;
    await go({ sendResult: limit, runs: [{ ...run(), attempts: 1 }] });
    expect(updates.find((u) => u.patch.attempts === 2)).toBeTruthy();
    expect(patch()).toMatchObject({ status: "agendado" });
    expect(sent[0].opts.idempotencyKey).toBe("naya-mkt-r1");
  });
  it("3ª falha temporária: encerra como falhou (teto de 3), em vez de adiar para sempre", async () => {
    const r = await go({ sendResult: limit, runs: [{ ...run(), attempts: 2 }] });
    expect(r).toMatchObject({ failed: 1, postponed: 0 });
    expect(patch()).toMatchObject({ status: "falhou" });
    expect(String(patch()?.reason)).toMatch(/3 tentativas/);
  });
});

describe("Serviço de e-mail desligado (falta configuração)", () => {
  const VARS = ["RESEND_API_KEY", "EMAIL_ALLOWED_FROM_DOMAINS", "EMAIL_SHARED_DOMAIN", "NAYA_SECRET", "NEXT_PUBLIC_SITE_URL"] as const;
  const saved = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));
  const restore = () => { for (const v of VARS) { if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v]; } };
  beforeEach(restore);

  it.each(VARS)("sem %s: nada de marketing é enviado (a fila volta intacta) e não dá erro", async (v) => {
    delete process.env[v];
    expect(emailServiceProblem()).toMatch(/Serviço de e-mail ainda não ligado/);
    expect(senderProblem(base().sender as never, senderPolicy(), "studio-exemplo")).toMatch(/Serviço de e-mail ainda não ligado/);
    const r = await go();
    expect(r).toEqual({ processed: 0, sent: 0, skipped: 0, failed: 0, postponed: 0 });
    expect(patch()).toMatchObject({ status: "agendado", claimed_at: null }); // devolvida, não consumida
    expect(sent).toHaveLength(0);
    expect(await startDueExecutions()).toBe(0);
    restore();
  });
  it("sem a configuração, o e-mail disparado por evento é pulado com o motivo (não fica velho na fila)", async () => {
    delete process.env.EMAIL_SHARED_DOMAIN;
    const r = await go({ machine: EVENT_MACHINE, runs: [eventRun()] });
    expect(r).toMatchObject({ processed: 1, skipped: 1, sent: 0 });
    expect(patch()).toMatchObject({ status: "pulado", reason: "Serviço de e-mail ainda não ligado." });
    expect(sent).toHaveLength(0);
  });
  it("EMAIL_SHARED_DOMAIN fora da lista autorizada também mantém desligado", async () => {
    process.env.EMAIL_SHARED_DOMAIN = "outro.com";
    expect(emailServiceProblem()).toMatch(/ainda não ligado/);
    expect((await go()).processed).toBe(0);
  });
  it("com tudo configurado, o serviço está ligado", () => {
    expect(emailServiceProblem()).toBeNull();
  });
});

const EVENT_MACHINE = {
  kind: "personalizada", active: true, archived_at: null, email_template_id: null, audience: null, min_interval_days: null, trigger_event: "compareceu",
  channels: ["whatsapp", "email"], steps: [{ delay_minutes: 0, text: "Oi", channels: ["whatsapp", "email"], email_template_id: "t1" }],
};
const eventRun = (id = "r1") => ({ ...run(id), step: 0, appointment_id: "ag1", conversation_id: null });
const APPT = { starts_at: "2026-10-01T10:00:00-03:00", status: "compareceu", offerings: { name: "Limpeza de pele" }, professionals: { name: "Ana" } };
const TEMPLATE_EVENT = { subject: "Como foi {servico}?", body: "Oi {primeiro_nome}, como foi {servico} com {profissional} às {hora}?", button_label: null, button_url: null, active: true, archived_at: null };
const goEvent = (over: Partial<Cfg> = {}) => go({ machine: EVENT_MACHINE, runs: [eventRun()], appointment: APPT, template: TEMPLATE_EVENT, ...over });

describe("Passo de e-mail de uma Máquina (evento): parar quando", () => {
  const withStop = (stop: string[]) => ({ ...EVENT_MACHINE, stop_when: stop });
  it("respondeu (em qualquer canal, inclusive no chat): o e-mail pendente é pulado e nada é enviado", async () => {
    const r = await goEvent({ machine: withStop(["respondeu"]), replied: true });
    expect(r).toMatchObject({ processed: 1, sent: 0 });
    expect(patch()).toMatchObject({ status: "pulado" });
    expect(String(patch()?.reason)).toMatch(/respondeu/);
    expect(sent).toHaveLength(0);
  });
  for (const stopError of ["conversas", "mensagens"] as const) {
    it(`erro na leitura de ${stopError}: o e-mail NÃO é enviado e volta para a fila (tentativa +1, com o erro registrado)`, async () => {
      const r = await goEvent({ machine: withStop(["respondeu"]), stopError });
      expect(sent).toHaveLength(0);
      expect(r).toMatchObject({ sent: 0 });
      expect(updates.find((u) => u.patch.attempts === 1 && String(u.patch.last_error).includes(stopError))).toBeTruthy();
      expect(patch()).toMatchObject({ status: "agendado" });
    });
  }
  it("na 3ª tentativa sem conseguir ler: falha com motivo rastreável, sem enviar", async () => {
    const r = await goEvent({ machine: withStop(["respondeu"]), stopError: "mensagens", runs: [{ ...eventRun(), attempts: 2 }] });
    expect(sent).toHaveLength(0);
    expect(r).toMatchObject({ sent: 0 });
    expect(patch()).toMatchObject({ status: "falhou" });
    expect(String(patch()?.reason)).toMatch(/não foi enviada/);
  });
  it("respondeu configurado e sem resposta: envia; sem stop_when, a resposta não interrompe", async () => {
    expect((await goEvent({ machine: withStop(["respondeu"]), replied: false })).sent).toBe(1);
    claimed.n = 0; // o lote simulado é entregue uma vez por teste
    expect((await goEvent({ replied: true })).sent).toBe(1);
  });
});

describe("Passo de e-mail de uma Máquina (evento)", () => {
  it("envia o template com as variáveis do atendimento, descadastro e remetente da empresa", async () => {
    const r = await goEvent({ vars: { primeiro_nome: "Carla", empresa: "Studio Exemplo" } });
    expect(r).toMatchObject({ processed: 1, sent: 1 });
    expect(patch()).toMatchObject({ status: "enviado" });
    expect(sent[0].subject).toBe("Como foi Limpeza de pele?");
    expect(sent[0].html).toContain("Oi Carla, como foi Limpeza de pele com Ana às 10:00?");
    expect(sent[0].html).not.toMatch(/\{[a-z_]+\}/);
    expect(sent[0].html).toMatch(/\/sair-email\/c1\?t=/);
    expect(sent[0].opts).toMatchObject({ from: "Studio Exemplo <studio-exemplo@naya.com.br>" });
  });
  it("não aplica filtros de público nem a frequência do marketing, nem é adiado pelo teto diário da empresa", async () => {
    const r = await goEvent({ stillInAudience: false, lastAnyMarketing: new Date(Date.now() - 3600000).toISOString(), lastSameMachine: new Date().toISOString(), sentToday: 500 });
    expect(r.sent).toBe(1);
  });
  it.each([
    ["contato descadastrado do e-mail", { contact: { id: "c1", name: "C", email: "c@x.com", opted_out_at: null, email_opted_out_at: "2026-10-01", created_at: "2026-01-01" } }, /descadastrado/i],
    ["'sair' do chat", { contact: { id: "c1", name: "C", email: "c@x.com", opted_out_at: "2026-10-01", email_opted_out_at: null, created_at: "2026-01-01" } }, /sair/],
    ["gatilho que não vale mais (agendamento mudou)", { appointment: { ...APPT, status: "marcado" } }, /mudou de situação/],
    ["template desativado", { template: { ...TEMPLATE_EVENT, active: false } }, /Template desativado/],
    ["variável sem valor", { template: { ...TEMPLATE_EVENT, body: "Oi {primeiro_nome} {cidade}" } }, /informação que não existe/],
    ["limite diário do contato no e-mail", { contactSentToday: 3 }, /Limite diário/],
    ["máquina desligada", { machine: { ...EVENT_MACHINE, active: false } }, /desligada/],
    ["passo sem e-mail (canal retirado)", { machine: { ...EVENT_MACHINE, steps: [{ delay_minutes: 0, text: "Oi", channels: ["whatsapp"] }] } }, /canal foi retirado/],
    ["passo sem template", { machine: { ...EVENT_MACHINE, steps: [{ delay_minutes: 0, channels: ["email"] }] } }, /sem template/],
  ] as [string, Partial<Cfg>, RegExp][])("pula: %s", async (_n, over, reason) => {
    const r = await goEvent(over);
    expect(r.skipped).toBe(1);
    expect(sent).toHaveLength(0);
    expect(patch()).toMatchObject({ status: "pulado" });
    expect(String(patch()?.reason)).toMatch(reason);
  });
  it("silêncio global adia; remetente fora da regra falha", async () => {
    expect((await goEvent({ quiet: true })).postponed).toBe(1);
    claimed.n = 0; updates.length = 0;
    const r = await goEvent({ sender: { from_name: "X", from_address: "outra@naya.com.br", reply_to: null } });
    expect(r.failed).toBe(1);
    expect(sent).toHaveLength(0);
  });
});
