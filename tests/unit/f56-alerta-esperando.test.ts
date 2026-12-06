// F56: alerta que repete no painel enquanto um cliente espera a equipe (no lugar do e-mail urgente; decisão do dono de 06/12/2026).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { waitingForTeam, WAITING_ALERT_MS } from "@/lib/alert-sound";

const h = vi.hoisted(() => ({ perms: ["conversas"] as string[], calls: [] as { table: string; filters: [string, unknown][] }[], convs: [] as unknown[], replies: [] as unknown[] }));
vi.mock("@/lib/data", () => ({
  getClientBySlug: async () => ({ id: "empresa-A", slug: "a" }),
  myPerms: async () => h.perms,
  hasPerm: (p: string[], k: string) => p.includes(k),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const call = { table, filters: [] as [string, unknown][] };
      h.calls.push(call);
      const q: Record<string, unknown> = {};
      for (const k of ["select", "order", "limit", "gte"]) q[k] = () => q;
      q.eq = (c: string, v: unknown) => { call.filters.push([c, v]); return q; };
      q.in = (c: string, v: unknown) => { call.filters.push([c, v]); return q; };
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: table === "conversations" ? h.convs : h.replies }).then(ok);
      return q;
    },
  }),
}));
import { GET } from "@/app/c/[slug]/esperando/route";

const call = () => GET(new Request("http://x/c/a/esperando"), { params: Promise.resolve({ slug: "a" }) } as never).then((r) => r.json());

describe("waitingForTeam", () => {
  const conv = (id: string, handoff_at: string | null) => ({ id, handoff_at, name: null });
  it("sem resposta da equipe: esperando; equipe respondeu depois da passagem: não", () => {
    const list = [conv("c1", "2026-12-06T10:00:00Z"), conv("c2", "2026-12-06T10:00:00Z")];
    expect(waitingForTeam(list, [{ conversation_id: "c2", created_at: "2026-12-06T10:05:00Z" }]).map((c) => c.id)).toEqual(["c1"]);
  });
  it("resposta antiga (antes de passar de novo para a equipe) não conta", () => {
    expect(waitingForTeam([conv("c1", "2026-12-06T10:00:00Z")], [{ conversation_id: "c1", created_at: "2026-12-06T09:00:00Z" }])).toHaveLength(1);
  });
  it("repete a cada minuto", () => expect(WAITING_ALERT_MS).toBe(60000));
});

describe("rota /c/[slug]/esperando", () => {
  beforeEach(() => { h.perms = ["conversas"]; h.calls = []; h.convs = []; h.replies = []; });
  it("sem acesso a Conversas: desligado e sem consulta", async () => {
    h.perms = ["dashboard"];
    expect(await call()).toEqual({ enabled: false });
    expect(h.calls).toHaveLength(0);
  });
  it("só a empresa do endereço: as consultas filtram pela empresa conferida no servidor", async () => {
    h.convs = [{ id: "c1", handoff_at: "2026-12-06T10:00:00Z", contacts: { name: "Ana" } }];
    h.replies = [];
    expect(await call()).toEqual({ enabled: true, waiting: [{ id: "c1", handoff_at: "2026-12-06T10:00:00Z", name: "Ana" }] });
    for (const c of h.calls) expect(c.filters).toContainEqual(["client_id", "empresa-A"]);
    expect(h.calls.find((c) => c.table === "conversations")!.filters).toContainEqual(["status", "humano"]);
    expect(h.calls.find((c) => c.table === "messages")!.filters).toContainEqual(["author", "equipe"]);
  });
  it("equipe já respondeu: lista vazia (o alerta para)", async () => {
    h.convs = [{ id: "c1", handoff_at: "2026-12-06T10:00:00Z", contacts: null }];
    h.replies = [{ conversation_id: "c1", created_at: "2026-12-06T10:02:00Z" }];
    expect(await call()).toEqual({ enabled: true, waiting: [] });
  });
});
