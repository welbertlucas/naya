// F67: página pública de agendamento (/agendar/<slug>), sem login. Prova que a empresa vem sempre do endereço
// (nunca do formulário), que robô, aceite e dados inválidos são barrados antes de gravar, e os limites da reserva.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDaysISO } from "@/lib/csv";
import { fakeAdmin, form, landing, REDIRECT } from "../support/fake-admin";

const h = vi.hoisted(() => ({
  admin: null as unknown as ReturnType<typeof import("../support/fake-admin").fakeAdmin>,
  cfg: null as unknown,
  slots: [] as { time: string; professionalId: string | null; held: boolean }[],
  resolved: { contact: { id: "contato-1", isNew: true, identityAttached: false } } as unknown,
  resolveArgs: [] as unknown[][],
  jar: new Map<string, string>(),
}));

vi.mock("next/navigation", () => ({ redirect: REDIRECT }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (k: string) => (h.jar.has(k) ? { value: h.jar.get(k) } : undefined), set: (k: string, v: string) => h.jar.set(k, v) }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin.db }));
vi.mock("@/lib/booking", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking")>()),
  bookingConfig: async () => h.cfg,
  daySlots: async () => h.slots,
}));
vi.mock("@/lib/contact-resolve", () => ({
  resolveContact: async (...args: unknown[]) => { h.resolveArgs.push(args); if (h.resolved instanceof Error) throw h.resolved; return h.resolved; },
}));

const { bookOnline, holdSlot } = await import("@/app/agendar/[slug]/actions");

const DAY = addDaysISO(3);
const TOKEN = "11111111-2222-3333-4444-555555555555";
const OFFER = { id: "svc-1", name: "Avaliação", duration: 60, price: 90 };
const base = (extra: Record<string, string> = {}) =>
  form({ slug: "academia-a", s: OFFER.id, p: "", d: DAY, h: "10:00", nome: "Maria Souza", whatsapp: "(61) 99999-8888", aceite: "on", ...extra });

beforeEach(() => {
  h.admin = fakeAdmin();
  h.cfg = { client: { id: "empresa-A", name: "Academia A" }, settings: { enabled: true, needsApproval: false }, offerings: [OFFER] };
  h.slots = [{ time: "10:00", professionalId: "prof-1", held: false }];
  h.resolved = { contact: { id: "contato-1", isNew: true, identityAttached: false } };
  h.resolveArgs = [];
  h.jar = new Map([["naya_reserva", TOKEN]]);
});

const inserted = (t: string) => h.admin.writes.filter((w) => w.table === t && w.op === "insert").map((w) => w.payload!);

describe("bookOnline (marcar pela página pública)", () => {
  it("marca o horário na empresa do endereço, mesmo que o formulário traga outra empresa", async () => {
    const to = await landing(bookOnline(base({ client_id: "empresa-B", clientId: "empresa-B" })));
    const [appt] = inserted("appointments");
    expect(appt).toMatchObject({ client_id: "empresa-A", contact_id: "contato-1", professional_id: "prof-1", offering_id: OFFER.id, status: "marcado", source: "online", price: 90 });
    expect(to).toMatch(/^\/agendar\/academia-a\/confirmado\/appointments-\d+$/);
    expect(h.resolveArgs[0][1]).toBe("empresa-A");
    expect(inserted("crm_tasks")[0]).toMatchObject({ client_id: "empresa-A", contact_id: "contato-1", kind: "contato_equipe" });
    expect(h.admin.writes.every((w) => !JSON.stringify(w.payload ?? {}).includes("empresa-B"))).toBe(true);
  });

  it("campo escondido preenchido (robô): volta sem gravar nada e sem procurar contato", async () => {
    expect(await landing(bookOnline(base({ site: "http://spam" })))).toContain("erro=dados");
    expect(h.admin.writes).toEqual([]);
    expect(h.resolveArgs).toEqual([]);
  });

  it("agendamento online desligado ou endereço inexistente: volta para a página sem gravar", async () => {
    h.cfg = { ...(h.cfg as object), settings: { enabled: false, needsApproval: false } };
    expect(await landing(bookOnline(base()))).toBe("/agendar/academia-a");
    h.cfg = null;
    expect(await landing(bookOnline(base()))).toBe("/agendar/academia-a");
    expect(h.admin.writes).toEqual([]);
  });

  it.each([
    ["sem nome", { nome: "  " }, "erro=dados"],
    ["telefone inválido", { whatsapp: "123" }, "erro=dados"],
    ["sem o aceite", { aceite: "" }, "erro=aceite"],
    ["serviço de outra empresa", { s: "svc-de-outra" }, "erro=horario"],
    ["data malformada", { d: "amanhã" }, "erro=horario"],
    ["hora malformada", { h: "10h" }, "erro=horario"],
  ])("%s: recusa antes de gravar", async (_n, extra, erro) => {
    expect(await landing(bookOnline(base(extra)))).toContain(erro);
    expect(h.admin.writes).toEqual([]);
  });

  it("horário ocupado (sem reserva válida desta pessoa): recusa sem criar contato", async () => {
    h.slots = [{ time: "10:00", professionalId: "prof-1", held: true }];
    expect(await landing(bookOnline(base()))).toContain("erro=ocupado");
    expect(h.resolveArgs).toEqual([]);
    expect(inserted("appointments")).toEqual([]);
  });

  it("usa a própria reserva ainda válida, mesmo com o horário aparecendo como segurado", async () => {
    h.slots = [];
    h.admin.seed("booking_holds", { token: TOKEN, starts_at: new Date(`${DAY}T10:00:00-03:00`).toISOString(), professional_id: "prof-9", expires_at: new Date(Date.now() + 60_000).toISOString() });
    await landing(bookOnline(base()));
    expect(inserted("appointments")[0]).toMatchObject({ professional_id: "prof-9", client_id: "empresa-A" });
    expect(h.admin.rows("booking_holds")).toEqual([]); // a reserva é liberada depois de marcar
  });

  it("reserva vencida não vale: volta a conferir a agenda", async () => {
    h.slots = [];
    h.admin.seed("booking_holds", { token: TOKEN, starts_at: new Date(`${DAY}T10:00:00-03:00`).toISOString(), professional_id: "prof-9", expires_at: new Date(Date.now() - 1000).toISOString() });
    expect(await landing(bookOnline(base()))).toContain("erro=ocupado");
  });

  it("no máximo 3 horários futuros pela página por pessoa; cancelados e passados não contam", async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    h.admin.seed("appointments",
      { contact_id: "contato-1", source: "online", status: "marcado", starts_at: future },
      { contact_id: "contato-1", source: "online", status: "marcado", starts_at: future },
      { contact_id: "contato-1", source: "online", status: "cancelado", starts_at: future },
      { contact_id: "contato-1", source: "online", status: "marcado", starts_at: new Date(Date.now() - 86_400_000).toISOString() },
      { contact_id: "contato-1", source: "equipe", status: "marcado", starts_at: future });
    await landing(bookOnline(base()));
    expect(inserted("appointments")).toHaveLength(1); // 2 contam: ainda cabe o terceiro
    expect(await landing(bookOnline(base()))).toContain("erro=limite");
    expect(inserted("appointments")).toHaveLength(1);
  });

  it("dois pedidos no mesmo horário: o banco recusa (exclusão) e a pessoa vê 'ocupado', sem lembrete para a equipe", async () => {
    h.admin = fakeAdmin({ fail: (t, op) => (t === "appointments" && op === "insert" ? { code: "23P01", message: "conflicting key value violates exclusion constraint" } : null) });
    expect(await landing(bookOnline(base()))).toContain("erro=ocupado");
    expect(inserted("crm_tasks")).toEqual([]);
  });

  it("falha ao identificar o contato: volta com erro e não marca", async () => {
    h.resolved = new Error("banco fora");
    expect(await landing(bookOnline(base()))).toContain("erro=erro");
    expect(inserted("appointments")).toEqual([]);
  });

  it("empresa que aprova antes: entra como pendente e o lembrete diz que espera aprovação", async () => {
    h.cfg = { ...(h.cfg as object), settings: { enabled: true, needsApproval: true } };
    await landing(bookOnline(base({ obs: "x".repeat(800) })));
    expect(inserted("appointments")[0]).toMatchObject({ status: "pendente" });
    expect(String(inserted("appointments")[0].notes)).toHaveLength(500);
    expect(String(inserted("crm_tasks")[0].message)).toContain("esperando aprovação");
  });

  it("o nome é cortado em 120 caracteres e o telefone vai normalizado", async () => {
    await landing(bookOnline(base({ nome: "N".repeat(300) })));
    const input = h.resolveArgs[0][2] as { name: string; phone: string };
    expect(input.name).toHaveLength(120);
    expect(input.phone).toBe("5561999998888");
  });
});

describe("holdSlot (segurar o horário enquanto preenche)", () => {
  it("segura por 5 minutos na empresa do endereço e troca a reserva anterior da mesma pessoa", async () => {
    h.admin.seed("booking_holds", { token: TOKEN, starts_at: "antiga" }, { token: "outra-pessoa", starts_at: "dela" });
    const before = Date.now();
    const to = await landing(holdSlot(base({ client_id: "empresa-B" })));
    expect(to).toContain("reserva=1");
    const holds = h.admin.rows("booking_holds");
    expect(holds.map((x) => x.starts_at)).toEqual(["dela", new Date(`${DAY}T10:00:00-03:00`).toISOString()]);
    const mine = holds[1];
    expect(mine).toMatchObject({ client_id: "empresa-A", professional_id: "prof-1", token: TOKEN });
    expect(Date.parse(String(mine.ends_at)) - Date.parse(String(mine.starts_at))).toBe(60 * 60_000);
    const ttl = Date.parse(String(mine.expires_at)) - before;
    expect(ttl).toBeGreaterThanOrEqual(5 * 60_000 - 50);
    expect(ttl).toBeLessThanOrEqual(5 * 60_000 + 2000);
  });

  it("horário já segurado por outra pessoa ou sem profissional: recusa sem gravar", async () => {
    h.slots = [{ time: "10:00", professionalId: "prof-1", held: true }];
    expect(await landing(holdSlot(base()))).toContain("erro=ocupado");
    h.slots = [{ time: "10:00", professionalId: null, held: false }];
    expect(await landing(holdSlot(base()))).toContain("erro=ocupado");
    h.slots = [];
    expect(await landing(holdSlot(base()))).toContain("erro=ocupado");
    expect(h.admin.writes).toEqual([]);
  });

  it("agendamento desligado: não segura nada", async () => {
    h.cfg = { ...(h.cfg as object), settings: { enabled: false } };
    expect(await landing(holdSlot(base()))).toBe("/agendar/academia-a");
    expect(h.admin.writes).toEqual([]);
  });

  it("cookie ausente ou adulterado: cria um código novo e não apaga a reserva de quem tinha o código forjado", async () => {
    h.jar = new Map([["naya_reserva", "x'; drop table"]]);
    h.admin.seed("booking_holds", { token: "x'; drop table", starts_at: "de-alguem" });
    await landing(holdSlot(base()));
    const token = h.jar.get("naya_reserva")!;
    expect(token).toMatch(/^[a-f0-9-]{36}$/);
    expect(h.admin.rows("booking_holds").map((x) => x.token)).toEqual(["x'; drop table", token]);
  });
});
