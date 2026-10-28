// Máquina "Ativos sem passagem": o que o conector cria depois de cada leitura (createAbsenceRuns, só para quem já fez o primeiro contato) e a conversa por onde a Naya fala com o aluno
// (findWhatsAppConversation: só a que ele já tem). Banco simulado, sem rede.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Tables = Record<string, unknown>;
let data: Tables;
const inserts: { table: string; rows: Record<string, unknown>[] }[] = [];
let insertFail: ((table: string, rows: Record<string, unknown>[]) => { code?: string; message: string } | null) | null = null;
let readError = false;
let existingConversation: { id: string; kind?: string } | null = null;
vi.mock("@/lib/conversation-pick", () => ({ latestDeliverableConversation: async () => existingConversation }));

const baseFrom = (table: string) => {
  const c: Record<string, unknown> = {};
  for (const m of ["order", "limit", "not", "is", "like", "in", "eq"]) c[m] = () => c;
  c.select = () => c;
  c.maybeSingle = async () => ({ data: (data[table] as unknown) ?? null, error: null });
  c.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: readError && table === "evo_members" ? null : ((data[table] as unknown[]) ?? []), error: readError && table === "evo_members" ? { message: "x" } : null }).then(ok);
  c.insert = (row: Record<string, unknown> | Record<string, unknown>[]) => {
    const rows = Array.isArray(row) ? row : [row];
    inserts.push({ table, rows });
    const error = insertFail?.(table, rows) ?? null;
    return { error, then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error }).then(ok) };
  };
  return c;
};
const fakeDb = { from: baseFrom } as never;

const { createAbsenceRuns } = await import("@/lib/evo/ausencia-data");
const { findWhatsAppConversation } = await import("@/lib/evo/outbound");

const NOW = new Date("2026-10-28T12:00:00Z");
const CONN = { id: "conn-1", client_id: "empresa-1", absence_since: "2026-10-01" };
const member = (contact_id: string, last_access_date: string) => ({ contact_id, active: true, last_access_date, updated_at: "2026-10-27T10:00:00Z" });
const mid = () => 0.5; // 30 s entre uma e outra
const runsInserted = () => inserts.filter((i) => i.table === "automation_runs").flatMap((i) => i.rows);

beforeEach(() => {
  data = {
    automations: { id: "maq-1", active: true, steps: [{ text: "Oi {dias}", days: 14 }] },
    evo_members: [member("a", "2026-10-10"), member("b", "2026-10-12")],
    contacts: [{ id: "a" }, { id: "b" }], // quem já fez o primeiro contato (a consulta já filtra por first_contact_at)
    automation_runs: [],
  };
  inserts.length = 0; insertFail = null; readError = false; existingConversation = null;
});

describe("createAbsenceRuns", () => {
  it("cria uma execução por aluno ausente que já escreveu, no WhatsApp, com a chave da ausência e 20 a 40 s entre elas", async () => {
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toEqual({ created: 2, sem_contato: 0 });
    const rows = runsInserted();
    expect(rows.map((r) => r.event_key)).toEqual(["ausencia:2026-10-10", "ausencia:2026-10-12"]);
    expect(rows[0]).toMatchObject({ client_id: "empresa-1", automation_id: "maq-1", contact_id: "a", step: 0, status: "agendado", channel: "whatsapp", due_at: "2026-10-28T12:00:00.000Z" });
    expect(rows[1].due_at).toBe("2026-10-28T12:00:30.000Z");
  });
  it("aluno ausente que nunca escreveu (sem primeiro contato) não entra na fila e é só contado", async () => {
    data.contacts = [{ id: "b" }]; // a nunca escreveu
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toEqual({ created: 1, sem_contato: 1 });
    expect(runsInserted().map((r) => r.contact_id)).toEqual(["b"]);
    inserts.length = 0;
    data.contacts = [];
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toEqual({ created: 0, sem_contato: 2 });
    expect(inserts).toHaveLength(0);
  });
  it("máquina desligada, sem o dia em que foi ligada, ou sem ausentes: não cria nada", async () => {
    const zero = { created: 0, sem_contato: 0 };
    data.automations = { id: "maq-1", active: false, steps: [{ text: "x", days: 14 }] };
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toEqual(zero);
    data.automations = { id: "maq-1", active: true, steps: [{ text: "x", days: 14 }] };
    expect(await createAbsenceRuns(fakeDb, { ...CONN, absence_since: null }, "2026-10-28", NOW, mid)).toEqual(zero);
    data.evo_members = [member("c", "2026-10-27")];
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toEqual(zero);
    expect(inserts).toHaveLength(0);
  });
  it("usa os dias da máquina (3 a 90): a está há 18 dias e b há 16; com 17 só a entra, com 30 ninguém", async () => {
    const early = { ...CONN, absence_since: "2026-08-01" };
    data.automations = { id: "maq-1", active: true, steps: [{ text: "x", days: 17 }] };
    expect((await createAbsenceRuns(fakeDb, early, "2026-10-28", NOW, mid)).created).toBe(1);
    expect(runsInserted().map((r) => r.contact_id)).toEqual(["a"]);
    inserts.length = 0;
    data.automations = { id: "maq-1", active: true, steps: [{ text: "x", days: 30 }] };
    expect((await createAbsenceRuns(fakeDb, early, "2026-10-28", NOW, mid)).created).toBe(0);
    expect(inserts).toHaveLength(0);
  });
  it("quem já tem execução desta ausência não entra de novo; uma ausência nova (outra data) entra", async () => {
    data.automation_runs = [{ contact_id: "a", event_key: "ausencia:2026-10-10" }];
    expect((await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).created).toBe(1);
    expect(runsInserted().map((r) => r.contact_id)).toEqual(["b"]);
    inserts.length = 0;
    data.automation_runs = [{ contact_id: "a", event_key: "ausencia:2026-09-01" }]; // ausência antiga: já passou e voltou
    expect((await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).created).toBe(2);
  });
  it("as novas saem depois das que já estão na fila (nunca em rajada)", async () => {
    const wrapped = { from: (t: string) => { const c = baseFrom(t); if (t === "automation_runs" && data.pendente) { c.maybeSingle = async () => ({ data: data.pendente, error: null }); } return c; } } as never;
    data.pendente = { due_at: "2026-10-28T12:10:00.000Z" };
    await createAbsenceRuns(wrapped, CONN, "2026-10-28", NOW, mid);
    expect(Date.parse(String(runsInserted()[0].due_at))).toBeGreaterThanOrEqual(Date.parse("2026-10-28T12:10:20.000Z"));
  });
  it("duas rodadas ao mesmo tempo: se o lote bate na chave única, tenta uma a uma e conta só as que entraram", async () => {
    let first = true;
    insertFail = (_t, rows) => { if (rows.length > 1 && first) { first = false; return { code: "23505", message: "duplicate" }; } if (rows.length === 1 && rows[0].contact_id === "a") return { code: "23505", message: "duplicate" }; return null; };
    expect((await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).created).toBe(1);
  });
  it("erro ao ler o espelho: devolve created = -1 e não derruba a rodada", async () => {
    readError = true;
    expect(await createAbsenceRuns(fakeDb, CONN, "2026-10-28", NOW, mid)).toEqual({ created: -1, sem_contato: 0 });
  });
});

describe("findWhatsAppConversation: só a conversa que o aluno já tem", () => {
  it("devolve a conversa de WhatsApp mais recente (oficial ou por QR)", async () => {
    existingConversation = { id: "conv-qr", kind: "whatsapp_gateway" };
    expect(await findWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toEqual({ id: "conv-qr" });
    existingConversation = { id: "conv-oficial", kind: "whatsapp" };
    expect(await findWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toEqual({ id: "conv-oficial" });
  });
  it("sem conversa, ou só com Instagram: nada (a Naya nunca abre conversa nova, nem cria identidade nem conversa)", async () => {
    existingConversation = null;
    expect(await findWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toBeNull();
    existingConversation = { id: "conv-insta", kind: "instagram" };
    expect(await findWhatsAppConversation(fakeDb, "empresa-1", "aluno-1")).toBeNull();
    expect(inserts).toHaveLength(0);
  });
});
