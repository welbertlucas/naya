// F47 (fatia 2): e-mail "WhatsApp por QR Code desconectado". Regras do texto (puras) e o envio (sendGatewayDownAlerts) com um banco em memória:
// só depois de 10 min, só para quem marcou a opção na mesma empresa, um aviso por queda, devolve a vez em erro temporário, ignora demo/ensaio/inativo.
// Nenhum envio real: @/lib/email é simulado.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
const sent: { to: string; subject: string; html: string; key?: string }[] = [];
let sendImpl: (to: string) => { ok: true; id: string } | { ok: false; error: string; transient?: true };

vi.mock("@/lib/email", () => ({
  sendEmail: async (to: string, subject: string, html: string, opts: { idempotencyKey?: string } = {}) => {
    const r = sendImpl(to);
    if (r.ok) sent.push({ to, subject, html, key: opts.idempotencyKey });
    return r;
  },
}));

// Construtor de consulta mínimo, no formato do supabase-js, sobre as linhas em memória.
function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let patch: Row | null = null;
  let single = false;
  let limit = Infinity;
  const b: Record<string, unknown> = {};
  const add = (f: (r: Row) => boolean) => { filters.push(f); return b; };
  b.select = () => b;
  b.update = (p: Row) => { patch = p; return b; };
  b.eq = (c: string, v: unknown) => add((r) => r[c] === v);
  b.neq = (c: string, v: unknown) => add((r) => r[c] !== v);
  b.is = (c: string, v: unknown) => add((r) => (r[c] ?? null) === v);
  b.not = (c: string, _op: string, v: unknown) => add((r) => (r[c] ?? null) !== v);
  b.lte = (c: string, v: string) => add((r) => String(r[c]) <= v);
  b.order = () => b;
  b.limit = (n: number) => { limit = n; return b; };
  b.maybeSingle = () => { single = true; return b; };
  b.then = (ok: (v: { data: unknown; error: unknown }) => unknown) => {
    const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r))).slice(0, limit);
    if (patch) for (const r of rows) Object.assign(r, patch);
    return Promise.resolve({ data: single ? rows[0] ?? null : rows.map((r) => ({ ...r })), error: null }).then(ok);
  };
  return b;
}
const loginEmail: Record<string, string> = { uOld: "antigo@a.test" };
const db = { from: (t: string) => query(t), auth: { admin: { getUserById: async (id: string) => ({ data: { user: loginEmail[id] ? { email: loginEmail[id] } : null } }) } } } as never;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));

const NOW = new Date("2026-12-07T15:00:00.000Z");
const minAgo = (m: number) => new Date(NOW.getTime() - m * 60000).toISOString();

beforeEach(() => {
  sent.length = 0;
  sendImpl = () => ({ ok: true, id: "x" });
  process.env.NEXT_PUBLIC_SITE_URL = "https://app.exemplo.test/";
  tables = {
    clients: [
      { id: "A", slug: "academia-a", name: "Academia <A>", timezone: "America/Sao_Paulo", demo: false },
      { id: "B", slug: "academia-b", name: "Academia B", timezone: "America/Sao_Paulo", demo: false },
      { id: "D", slug: "demo", name: "Demo", timezone: "America/Sao_Paulo", demo: true },
    ],
    channels: [
      { id: "chA", client_id: "A", name: "Recepção", kind: "whatsapp_gateway", active: true, settings: {} },
      { id: "chB", client_id: "B", name: "Comercial", kind: "whatsapp_gateway", active: true, settings: {} },
      { id: "chD", client_id: "D", name: "Demo", kind: "whatsapp_gateway", active: true, settings: {} },
    ],
    gateway_instances: [
      { id: "iA", client_id: "A", channel_id: "chA", status: "desconectado", down_since: minAgo(12), down_alert_at: null },
      { id: "iB", client_id: "B", channel_id: "chB", status: "desconectado", down_since: minAgo(5), down_alert_at: null }, // ainda não deu 10 min
      { id: "iD", client_id: "D", channel_id: "chD", status: "desconectado", down_since: minAgo(30), down_alert_at: null },
    ],
    members: [
      { client_id: "A", email: "dona@a.test", gateway_alert: true },
      { client_id: "A", email: "Dona@A.test", gateway_alert: true }, // repetido (maiúsculas): um e-mail só
      { client_id: "A", email: "recepcao@a.test", gateway_alert: false },
      { client_id: "B", email: "dono@b.test", gateway_alert: true },
      { client_id: "D", email: "demo@d.test", gateway_alert: true },
    ],
  };
});

describe("F47: regras do aviso", async () => {
  const r = await import("@/lib/gateway/down-alert-rules");
  it("hora no fuso da empresa e link para Canais", () => {
    expect(r.downSinceLabel("2026-12-07T14:48:00.000Z", "America/Sao_Paulo")).toBe("07/12 às 11:48");
    expect(r.downSinceLabel("2026-12-07T14:48:00.000Z", "fuso/invalido")).toBe("07/12 às 11:48");
    expect(r.channelsUrl("https://app.test/", "a b")).toBe("https://app.test/c/a%20b/configuracoes/canais");
  });
  it("escapa nome da empresa e do canal; sem endereço do site, não põe botão", () => {
    const html = r.renderDownAlertEmail({ clientName: "<script>", channelName: "Canal \"1\"", since: "07/12 às 11:48", url: "/c/x/configuracoes/canais" });
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<a ");
  });
});

describe("F47: sendGatewayDownAlerts", async () => {
  const { sendGatewayDownAlerts } = await import("@/lib/gateway/down-alert");

  it("avisa só quem marcou, na mesma empresa, só depois de 10 min, e ignora empresa demo", async () => {
    const out = await sendGatewayDownAlerts(db, NOW);
    expect(out).toEqual({ due: 1, sent: 1, skipped: 0, failed: 0 });
    expect(sent.map((s) => s.to)).toEqual(["dona@a.test"]);
    expect(sent[0].subject).toBe("WhatsApp desconectado: Academia <A>");
    expect(sent[0].html).toContain("https://app.exemplo.test/c/academia-a/configuracoes/canais");
    expect(sent[0].html).toContain("Academia &lt;A&gt;");
    expect(sent[0].key).toBe(`naya-gateway-caiu-iA-${new Date(minAgo(12)).getTime()}-dona@a.test`);
    expect(tables.gateway_instances.find((i) => i.id === "iA")!.down_alert_at).toBe(NOW.toISOString());
    expect(tables.gateway_instances.find((i) => i.id === "iB")!.down_alert_at).toBeNull();
    expect(tables.gateway_instances.find((i) => i.id === "iD")!.down_alert_at).toBeNull();
  });

  it("um aviso por queda: a rodada seguinte não manda de novo", async () => {
    await sendGatewayDownAlerts(db, NOW);
    sent.length = 0;
    const out = await sendGatewayDownAlerts(db, new Date(NOW.getTime() + 5 * 60000));
    expect(sent.map((s) => s.to)).toEqual(["dono@b.test"]); // a queda de A já foi avisada; a de B só agora passou dos 10 min
    expect(out.sent).toBe(1);
  });

  it("cadastro antigo sem e-mail na empresa: usa o e-mail de login da pessoa", async () => {
    tables.members = [{ client_id: "A", user_id: "uOld", email: null, gateway_alert: true }, { client_id: "A", user_id: "uNada", email: null, gateway_alert: true }];
    const out = await sendGatewayDownAlerts(db, NOW);
    expect(out.sent).toBe(1);
    expect(sent.map((s) => s.to)).toEqual(["antigo@a.test"]);
  });

  it("ninguém marcado: não reivindica (quem marcar durante a queda ainda recebe)", async () => {
    for (const m of tables.members) if (m.client_id === "A") m.gateway_alert = false;
    const out = await sendGatewayDownAlerts(db, NOW);
    expect(out.skipped).toBe(1);
    expect(tables.gateway_instances.find((i) => i.id === "iA")!.down_alert_at).toBeNull();
  });

  it("erro temporário em todos: devolve a vez; erro definitivo: não insiste", async () => {
    sendImpl = () => ({ ok: false, error: "x", transient: true });
    expect((await sendGatewayDownAlerts(db, NOW)).failed).toBe(1);
    expect(tables.gateway_instances.find((i) => i.id === "iA")!.down_alert_at).toBeNull();
    sendImpl = () => ({ ok: false, error: "endereço inválido" });
    await sendGatewayDownAlerts(db, NOW);
    expect(tables.gateway_instances.find((i) => i.id === "iA")!.down_alert_at).toBe(NOW.toISOString());
  });

  it("canal inativo, de ensaio ou de outra empresa não gera aviso", async () => {
    tables.channels[0].active = false;
    expect((await sendGatewayDownAlerts(db, NOW)).due).toBe(0);
    tables.channels[0].active = true;
    tables.channels[0].settings = { f44_ensaio: true };
    expect((await sendGatewayDownAlerts(db, NOW)).due).toBe(0);
    tables.channels[0].settings = {};
    tables.channels[0].client_id = "B"; // instância de A apontando para canal que é de B: não casa
    expect((await sendGatewayDownAlerts(db, NOW)).due).toBe(0);
    expect(sent).toEqual([]);
  });

  it("conexão de volta ou já avisada não entra", async () => {
    tables.gateway_instances[0].status = "conectado";
    expect((await sendGatewayDownAlerts(db, NOW)).due).toBe(0);
    tables.gateway_instances[0].status = "aguardando_qr";
    tables.gateway_instances[0].down_alert_at = minAgo(1);
    expect((await sendGatewayDownAlerts(db, NOW)).due).toBe(0);
  });
});
