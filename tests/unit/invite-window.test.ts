// Janela de 30 dias entre convites de pesquisa (manual, audiência e automático): regra única em invite-window.ts.
import { describe, expect, it } from "vitest";
import { contactsInsideInviteWindow, INVITE_WINDOW_MS, inviteWindowStart, isInsideInviteWindow } from "@/lib/invite-window";

const NOW = new Date("2026-12-01T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

type Row = { client_id: string; contact_id: string; created_at: string };
// Banco falso em memória que aplica os mesmos filtros (empresa, contatos, data) do helper.
function fakeDb(tables: Record<string, Row[]>, failOn?: string) {
  const calls: string[] = [];
  return {
    calls,
    from: (table: string) => ({
      select: () => ({
        eq: (_c: string, client: string) => ({
          in: (_k: string, ids: string[]) => ({
            gte: async (_t: string, since: string) => {
              calls.push(table);
              if (table === failOn) return { data: null, error: { message: "boom" } };
              return { data: (tables[table] ?? []).filter((r) => r.client_id === client && ids.includes(r.contact_id) && r.created_at >= since), error: null };
            },
          }),
        }),
      }),
    }),
  };
}

describe("inviteWindowStart", () => {
  it("é exatamente 30 dias antes de agora", () => {
    expect(INVITE_WINDOW_MS).toBe(30 * DAY);
    expect(inviteWindowStart(NOW)).toBe(ago(30 * DAY));
  });
});

describe("contactsInsideInviteWindow", () => {
  it("contato sem convite anterior: permitido", async () => {
    expect(await isInsideInviteWindow(fakeDb({}), "A", "c1", NOW)).toBe(false);
  });
  it("convite de 29 dias atrás (NPS manual ou automático): bloqueado", async () => {
    expect(await isInsideInviteWindow(fakeDb({ nps_invites: [{ client_id: "A", contact_id: "c1", created_at: ago(29 * DAY) }] }), "A", "c1", NOW)).toBe(true);
  });
  it("convite de pesquisa personalizada também bloqueia (qualquer pesquisa, não só a mesma)", async () => {
    expect(await isInsideInviteWindow(fakeDb({ survey_invites: [{ client_id: "A", contact_id: "c1", created_at: ago(2 * DAY) }] }), "A", "c1", NOW)).toBe(true);
  });
  it("janela completa (30 dias e 1 minuto): permitido", async () => {
    const db = fakeDb({ nps_invites: [{ client_id: "A", contact_id: "c1", created_at: ago(30 * DAY + 60_000) }] });
    expect(await isInsideInviteWindow(db, "A", "c1", NOW)).toBe(false);
  });
  it("audiência: separa elegíveis e inelegíveis em uma consulta por tabela", async () => {
    const db = fakeDb({
      nps_invites: [{ client_id: "A", contact_id: "c1", created_at: ago(DAY) }],
      survey_invites: [{ client_id: "A", contact_id: "c2", created_at: ago(10 * DAY) }, { client_id: "A", contact_id: "c3", created_at: ago(40 * DAY) }],
    });
    const blocked = await contactsInsideInviteWindow(db, "A", ["c1", "c2", "c3", "c4"], NOW);
    expect([...blocked].sort()).toEqual(["c1", "c2"]);
    expect(db.calls).toEqual(["nps_invites", "survey_invites"]);
  });
  it("isolamento: convite do mesmo contato em outra empresa não bloqueia", async () => {
    const db = fakeDb({ nps_invites: [{ client_id: "B", contact_id: "c1", created_at: ago(DAY) }] });
    expect(await isInsideInviteWindow(db, "A", "c1", NOW)).toBe(false);
  });
  it("lista grande é consultada em blocos de 200", async () => {
    const ids = Array.from({ length: 450 }, (_, i) => `c${i}`);
    const db = fakeDb({});
    await contactsInsideInviteWindow(db, "A", ids, NOW);
    expect(db.calls.length).toBe(6);
  });
  it("erro de leitura nunca vira 'pode enviar': lança", async () => {
    await expect(isInsideInviteWindow(fakeDb({}, "survey_invites"), "A", "c1", NOW)).rejects.toThrow("Falha ao conferir");
  });
});
