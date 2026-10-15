// F21: regras da cota global (puras) e o comportamento de sendEmail diante dela. Nenhum envio real: o SDK do Resend e o banco são simulados.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { quotaConfig, quotaLimits, quotaMessage, quotaRetryAt } from "@/lib/email-quota-rules";

const rpc = vi.fn();
const send = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));

describe("regras da cota", () => {
  it("defaults = Resend Free; valores inválidos voltam ao default", () => {
    expect(quotaConfig({})).toEqual({ daily: 100, monthly: 3000, reserveDaily: 20, warnPct: 80 });
    expect(quotaConfig({ EMAIL_GLOBAL_DAILY_LIMIT: "abc", EMAIL_GLOBAL_MONTHLY_LIMIT: "-5" })).toMatchObject({ daily: 100, monthly: 3000 });
    expect(quotaConfig({ EMAIL_GLOBAL_DAILY_LIMIT: "50", EMAIL_GLOBAL_MONTHLY_LIMIT: "1500" })).toMatchObject({ daily: 50, monthly: 1500 });
  });
  it("marketing deixa reserva para o operacional; operacional usa o teto inteiro", () => {
    const c = quotaConfig({});
    expect(quotaLimits(c, "operational")).toEqual({ daily: 100, monthly: 3000 });
    expect(quotaLimits(c, "bulk")).toEqual({ daily: 80, monthly: 2400 });
  });
  it("a reserva nunca zera o marketing", () => {
    const c = quotaConfig({ EMAIL_GLOBAL_DAILY_LIMIT: "10", EMAIL_GLOBAL_MONTHLY_LIMIT: "100", EMAIL_OPERATIONAL_RESERVE_DAILY: "999" });
    expect(quotaLimits(c, "bulk")).toEqual({ daily: 5, monthly: 50 });
  });
  it("quando tentar de novo: 12:00 UTC do dia seguinte ou do dia 1 do mês seguinte", () => {
    const now = new Date("2026-10-31T23:30:00Z");
    expect(quotaRetryAt("daily", now).toISOString()).toBe("2026-11-01T12:00:00.000Z");
    expect(quotaRetryAt("monthly", now).toISOString()).toBe("2026-11-01T12:00:00.000Z");
    expect(quotaRetryAt("monthly", new Date("2026-12-15T10:00:00Z")).toISOString()).toBe("2027-01-01T12:00:00.000Z");
  });
  it("mensagem diz qual limite acabou", () => {
    expect(quotaMessage("daily")).toMatch(/diário/);
    expect(quotaMessage("monthly")).toMatch(/mensal/);
  });
});

describe("sendEmail com a cota global", () => {
  beforeEach(() => {
    vi.resetModules(); rpc.mockReset(); send.mockReset();
    process.env.RESEND_API_KEY = "re_test";
    delete process.env.EMAIL_GLOBAL_DAILY_LIMIT; delete process.env.EMAIL_GLOBAL_MONTHLY_LIMIT;
    vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const load = async () => (await import("@/lib/email")).sendEmail;
  const okQuota = { data: [{ ok: true, scope: null, daily_used: 1, monthly_used: 1, warn: false }], error: null };

  it("cota esgotada: NÃO chama o Resend e devolve quota", async () => {
    rpc.mockResolvedValue({ data: [{ ok: false, scope: "daily", daily_used: 100, monthly_used: 100, warn: true }], error: null });
    const r = await (await load())("a@b.com", "s", "<p>x</p>");
    expect(r).toMatchObject({ ok: false, quota: "daily" });
    expect(send).not.toHaveBeenCalled();
  });
  it("cota livre: reserva e envia", async () => {
    rpc.mockResolvedValue(okQuota); send.mockResolvedValue({ data: { id: "e1" }, error: null });
    expect(await (await load())("a@b.com", "s", "<p>x</p>")).toEqual({ ok: true, id: "e1" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("marketing (bulk) pede o teto reduzido; operacional pede o inteiro", async () => {
    rpc.mockResolvedValue(okQuota); send.mockResolvedValue({ data: { id: "e1" }, error: null });
    const sendEmail = await load();
    await sendEmail("a@b.com", "s", "<p>x</p>", { bulk: true });
    await sendEmail("a@b.com", "s", "<p>x</p>");
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_daily_limit: 80, p_monthly_limit: 2400 });
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_daily_limit: 100, p_monthly_limit: 3000 });
  });
  it("o Resend recusa: devolve a reserva", async () => {
    rpc.mockResolvedValue(okQuota); send.mockResolvedValue({ data: null, error: { name: "validation_error", statusCode: 422, message: "x" } });
    const r = await (await load())("a@b.com", "s", "<p>x</p>");
    expect(r.ok).toBe(false);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["reserve_email_quota", "release_email_quota"]);
  });
  it("o contador falha: o envio segue (o Resend é a barreira final) e nada é devolvido", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    send.mockResolvedValue({ data: null, error: { name: "validation_error", statusCode: 422, message: "x" } });
    const r = await (await load())("a@b.com", "s", "<p>x</p>");
    expect(send).toHaveBeenCalledTimes(1);
    expect(r.ok).toBe(false);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["reserve_email_quota"]);
  });
  it("sem RESEND_API_KEY: nem reserva cota", async () => {
    delete process.env.RESEND_API_KEY;
    expect((await (await load())("a@b.com", "s", "<p>x</p>")).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});
