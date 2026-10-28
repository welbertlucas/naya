// Máquina "Ativos sem passagem": o que o conector cria depois de cada leitura (createAbsenceRuns) e a conversa que a Naya abre para falar primeiro com o aluno (openWhatsAppConversation).
// Banco simulado, sem rede.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Tables = Record<string, unknown>;
let data: Tables;
const inserts: { table: string; rows: Record<string, unknown>[] }[] = [];
let insertFail: ((table: string, rows: Record<string, unknown>[]) => { code?: string; message: string } | null) | null = null;
let readError = false;
let existingConversation: { id: string; kind?: string } | null = null;
vi.mock("@/lib/conversation-pick", () => ({ latestDeliverableConversation: async () => existingConversation }));

const fakeDb = {
  from: (table: string) => {
    const f: Record<string, unknown> = {};
    const c: Record<string, unknown> = {};
    for (const m of ["order", "limit", "not", "is", "like", "in"]) c[m] = () => c;
    c.select = () => c;
    c.eq = (k: string, v: unknown) => { f[k] = v; return c; };
    c.maybeSingle = async () => ({ data: (data[table] as unknown) ?? null, error: null });
    c.single = async () => ({ data: (data[`${table}:inserted`] as unknown) ?? null, error: data[`${table}:error`] ?? null });
    c.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: readError && table === "evo_members" ? null : ((data[table] as unknown[]) ?? []), error: readError && table === "evo_members" ? { message: "x" } : null }).then(ok);
    c.insert = (row: Record<string, unknown> | Record<string, unknown>[]) => {
      const rows = Array.isArray(row) ? row : [row];
      inserts.push({ table, rows });
      const error = insertFail?.(table, rows) ?? null;
      const r: Record<string, unknown> = { error };
      r.select = () => ({ single: async () => ({ data: (data[`${table}:inserted`] as unknown) ?? null, error }) });
      r.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error }).then(ok);
      return r;
    };
    return c;
  },
} as never;

const { createAbsenceRuns } = await import("@/lib/evo/ausencia-data");
const { openWhatsAppConversation } = await import("@/lib/evo/outbound");

const NOW = new Date("2026-10-28T12:00:00Z");
const CONN = { id: "conn-1", client_id: "empresa-1", absence_since: "2026-10-01" };
const member = (contact_id: string, last_access_date: string) => ({ contact_id, active: true, last_access_date, updated_at: "2026-10-27T10:00:00Z" });
const mid = () => 0.5; // 30 s entre uma e outra

beforeEach(() => {
  data = { automations: { id: "maq-1", active: true, steps: [{ text: "Oi {dias}", days: 14 }] }, evo_members: [member("a", "2026-10-10"), member("b", "2026-10-12")], automation_runs: [] };
  inserts.length = 0; insertFail = null; readError = false; existingConversation = null;
});

describe("createAbsenceRuns", () => {
  it("cria uma execução por aluno ausente, no WhatsApp, com a chave da ausência e um intervalo de 20 a 40 s entre elas", async () => {
    const n = await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid);
    expect(n).toBe(2);
    const rows = inserts.filter((i) => i.table === "automation_runs").flatMap((i) => i.rows);
    expect(rows.map((r) => r.event_key)).toEqual(["ausencia:2026-10-10", "ausencia:2026-10-12"]);
    expect(rows[0]).toMatchObject({ client_id: "empresa-1", automation_id: "maq-1", contact_id: "a", step: 0, status: "agendado", channel: "whatsapp", due_at: "2026-10-28T12:00:00.000Z" });
    expect(rows[1].due_at).toBe("2026-10-28T12:00:30.000Z");
  });
  it("máquina desligada, sem o dia em que foi ligada, ou sem ausentes: não cria nada", async () => {
    data.automations = { id: "maq-1", active: false, steps: [{ text: "x", days: 14 }] };
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toBe(0);
    data.automations = { id: "maq-1", active: true, steps: [{ text: "x", days: 14 }] };
    expect(await createAbsenceRuns(fakeDb, { ...CONN, absence_since: null }, "2026-10-28", NOW, mid)).toBe(0);
    data.evo_members = [member("c", "2026-10-27")];
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toBe(0);
    expect(inserts).toHaveLength(0);
  });
  it("usa os dias da máquina (3 a 90): a está há 18 dias e b há 16; com 17 só a entra, com 30 ninguém", async () => {
    const early = { ...CONN, absence_since: "2026-08-01" };
    data.automations = { id: "maq-1", active: true, steps: [{ text: "x", days: 17 }] };
    expect(await createAbsenceRuns(fakeDb, early, "2026-10-28", NOW, mid)).toBe(1);
    expect(inserts.filter((i) => i.table === "automation_runs").flatMap((i) => i.rows).map((r) => r.contact_id)).toEqual(["a"]);
    inserts.length = 0;
    data.automations = { id: "maq-1", active: true, steps: [{ text: "x", days: 30 }] };
    expect(await createAbsenceRuns(fakeDb, early, "2026-10-28", NOW, mid)).toBe(0);
    expect(inserts).toHaveLength(0);
  });
  it("quem já tem execução desta ausência não entra de novo; uma ausência nova (outra data) entra", async () => {
    data.automation_runs = [{ contact_id: "a", event_key: "ausencia:2026-10-10" }];
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toBe(1);
    const rows = inserts.filter((i) => i.table === "automation_runs").flatMap((i) => i.rows);
    expect(rows.map((r) => r.contact_id)).toEqual(["b"]);
    inserts.length = 0;
    data.automation_runs = [{ contact_id: "a", event_key: "ausencia:2026-09-01" }]; // ausência antiga: já passou e voltou
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toBe(2);
  });
  it("as novas saem depois das que já estão na fila (nunca em rajada)", async () => {
    data.automation_runs = [];
    (data as Tables)["automation_runs"] = [];
    // a consulta do maior horário pendente devolve uma linha com due_at no futuro
    const original = fakeDb as unknown as { from: (t: string) => Record<string, unknown> };
    const wrapped = { from: (t: string) => { const c = original.from(t) as Record<string, unknown>; if (t === "automation_runs") { const m = c.maybeSingle as () => Promise<unknown>; c.maybeSingle = async () => (data.pendente ? { data: data.pendente, error: null } : m()); } return c; } } as never;
    data.pendente = { due_at: "2026-10-28T12:10:00.000Z" };
    await createAbsenceRuns(wrapped, CONN, "2026-10-28", NOW, mid);
    const rows = inserts.filter((i) => i.table === "automation_runs").flatMap((i) => i.rows);
    expect(Date.parse(String(rows[0].due_at))).toBeGreaterThanOrEqual(Date.parse("2026-10-28T12:10:20.000Z"));
  });
  it("duas rodadas ao mesmo tempo: se o lote bate na chave única, tenta uma a uma e conta só as que entraram", async () => {
    let first = true;
    insertFail = (_t, rows) => { if (rows.length > 1 && first) { first = false; return { code: "23505", message: "duplicate" }; } if (rows.length === 1 && rows[0].contact_id === "a") return { code: "23505", message: "duplicate" }; return null; };
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toBe(1);
  });
  it("erro ao ler o espelho: devolve -1 e não derruba a rodada", async () => {
    readError = true;
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toBe(-1);
  });
});

describe("openWhatsAppConversation", () => {
  const setup = (over: Tables = {}) => { data = { channels: { id: "canal-qr" }, contacts: { phone: "(61) 99212-0001" }, contact_identities: null, "conversations:inserted": { id: "conv-nova" }, ...over }; };

  it("já tem conversa de WhatsApp (oficial ou por QR): usa a mais recente, sem criar nada", async () => {
    setup(); existingConversation = { id: "conv-velha", kind: "whatsapp_gateway" };
    expect(await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toEqual({ ok: true, id: "conv-velha", created: false });
    existingConversation = { id: "conv-oficial", kind: "whatsapp" };
    expect(await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toEqual({ ok: true, id: "conv-oficial", created: false });
    expect(inserts).toHaveLength(0);
  });
  it("sem conversa de WhatsApp (nenhuma, ou só Instagram): registra o celular dele no canal QR e abre uma conversa com a IA", async () => {
    for (const ex of [null, { id: "conv-insta", kind: "instagram" }]) {
      setup(); existingConversation = ex; inserts.length = 0;
      expect(await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toEqual({ ok: true, id: "conv-nova", created: true });
      expect(inserts.find((i) => i.table === "contact_identities")?.rows[0]).toEqual({ client_id: "empresa-1", contact_id: "aluno-1", channel_kind: "whatsapp_gateway", external_id: "5561992120001" });
      expect(inserts.find((i) => i.table === "conversations")?.rows[0]).toEqual({ client_id: "empresa-1", contact_id: "aluno-1", channel_id: "canal-qr", status: "ia" });
    }
  });
  it("se o celular já está registrado para ele no canal, não duplica a identidade; se está para OUTRO contato, não abre conversa", async () => {
    setup({ contact_identities: { contact_id: "aluno-1" } });
    expect((await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).ok).toBe(true);
    expect(inserts.some((i) => i.table === "contact_identities")).toBe(false);
    inserts.length = 0;
    setup({ contact_identities: { contact_id: "outro" } });
    expect(await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toEqual({ ok: false, reason: "Esse número já pertence a outro contato." });
    expect(inserts).toHaveLength(0);
  });
  it("sem WhatsApp por QR conectado ou sem celular válido: não abre conversa e diz o motivo", async () => {
    setup({ channels: null });
    expect(await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toEqual({ ok: false, reason: "Nenhum WhatsApp por QR conectado para iniciar a conversa." });
    for (const phone of [null, "", "123", "(11) 1234"]) {
      setup({ contacts: { phone } });
      expect(await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1"), String(phone)).toEqual({ ok: false, reason: "O aluno não tem celular válido cadastrado." });
    }
    expect(inserts).toHaveLength(0);
  });
  it("erro ao gravar a identidade ou a conversa: devolve o motivo, sem lançar", async () => {
    setup(); insertFail = (t) => (t === "contact_identities" ? { message: "x" } : null);
    expect((await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).ok).toBe(false);
    setup({ "conversations:error": { message: "x" }, "conversations:inserted": null }); insertFail = null;
    expect(await openWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toEqual({ ok: false, reason: "Não foi possível abrir a conversa com o aluno." });
  });
});
