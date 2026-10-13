// F20: a rota do webhook do Resend. Banco falso: registra o que seria atualizado.
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Update = { table: string; set: Record<string, unknown>; ilike: [string, string]; isNull: [string, null] };
let updates: Update[] = [];
let failWith: string | null = null;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      update: (set: Record<string, unknown>) => ({
        ilike: (col: string, val: string) => ({
          is: async (c: string, v: null) => {
            updates.push({ table, set, ilike: [col, val], isNull: [c, v] });
            return { error: failWith ? { message: failWith } : null };
          },
        }),
      }),
    }),
  }),
}));

const { POST, MAX_BODY } = await import("@/app/api/email/resend-webhook/route");

const SECRET = `whsec_${Buffer.from("segredo-de-teste-do-resend-0123456789").toString("base64")}`;
const signed = (payload: unknown, over: { id?: string; ts?: string; secret?: string } = {}) => {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const id = over.id ?? "msg_1";
  const ts = over.ts ?? String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", Buffer.from((over.secret ?? SECRET).slice(6), "base64")).update(`${id}.${ts}.${body}`).digest("base64");
  return new Request("https://naya.test/api/email/resend-webhook", { method: "POST", body, headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}` } });
};
const bounce = (to: string[], type = "Permanent") => ({ type: "email.bounced", data: { to, bounce: { type } } });

beforeEach(() => { updates = []; failWith = null; process.env.RESEND_WEBHOOK_SECRET = SECRET; });

describe("POST /api/email/resend-webhook", () => {
  it("bounce permanente marca o contato como descadastrado do e-mail", async () => {
    const res = await POST(signed(bounce(["Carla@Exemplo.com"])));
    expect(res.status).toBe(200);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ table: "contacts", ilike: ["email", "carla@exemplo.com"], isNull: ["email_opted_out_at", null] });
    expect(typeof updates[0].set.email_opted_out_at).toBe("string");
    expect(Object.keys(updates[0].set)).toEqual(["email_opted_out_at"]);
  });
  it("reclamação de spam marca todos os endereços do evento", async () => {
    const res = await POST(signed({ type: "email.complained", data: { to: ["a@b.com", "c@d.com"] } }));
    expect(res.status).toBe(200);
    expect(updates.map((u) => u.ilike[1])).toEqual(["a@b.com", "c@d.com"]);
  });
  it("evento repetido é inofensivo: a atualização só alcança quem ainda não foi marcado", async () => {
    await POST(signed(bounce(["a@b.com"])));
    await POST(signed(bounce(["a@b.com"]), { id: "msg_2" }));
    expect(updates.every((u) => u.isNull[0] === "email_opted_out_at")).toBe(true);
  });
  it("bounce temporário e eventos que não suprimem respondem 200 sem tocar no banco", async () => {
    expect((await POST(signed(bounce(["a@b.com"], "Transient")))).status).toBe(200);
    expect((await POST(signed({ type: "email.delivered", data: { to: ["a@b.com"] } }))).status).toBe(200);
    expect(updates).toHaveLength(0);
  });
  it("endereço com _ ou % não vira curinga", async () => {
    await POST(signed(bounce(["a_b%@x.com"])));
    expect(updates[0].ilike[1]).toBe("a\\_b\\%@x.com");
  });
  it("assinatura inválida, ausente ou vencida: 401 e nada é gravado", async () => {
    expect((await POST(signed(bounce(["a@b.com"]), { secret: `whsec_${Buffer.from("outro").toString("base64")}` }))).status).toBe(401);
    expect((await POST(signed(bounce(["a@b.com"]), { ts: String(Math.floor(Date.now() / 1000) - 3600) }))).status).toBe(401);
    expect((await POST(new Request("https://naya.test/x", { method: "POST", body: JSON.stringify(bounce(["a@b.com"])) }))).status).toBe(401);
    expect(updates).toHaveLength(0);
  });
  it("sem RESEND_WEBHOOK_SECRET: 503 (o Resend repete depois) e nada é gravado", async () => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    expect((await POST(signed(bounce(["a@b.com"])))).status).toBe(503);
    expect(updates).toHaveLength(0);
  });
  it("corpo assinado mas que não é JSON: 400", async () => {
    expect((await POST(signed("isto não é json"))).status).toBe(400);
  });
  it("corpo grande demais: 413", async () => {
    expect((await POST(signed("x".repeat(MAX_BODY + 1)))).status).toBe(413);
  });
  it("erro do banco: 500, para o Resend tentar de novo", async () => {
    failWith = "boom";
    expect((await POST(signed(bounce(["a@b.com"])))).status).toBe(500);
  });
});
