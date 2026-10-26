// Lembrete do onboarding para o dono (painel e Cérebro): o estado vem do serviço (`notice`) e a apresentação de `OnboardingNotice`. Só o dono vê; nunca grava; nunca derruba a página.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OnboardingNotice } from "@/components/onboarding-notice";
import type { Ctx, NoticeState } from "@/lib/onboarding-service";
import { fakeTables } from "../support/fake-db";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const CLIENTE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DONO = "11111111-1111-4111-8111-111111111111";
const GERENTE = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-10-26T12:00:00.000Z");
const svc = () => import("@/lib/onboarding-service");

function montar(opts: { segment?: string; failRead?: (t: string) => boolean } = {}) {
  const f = fakeTables({
    roles: [{ id: "r-dono", client_id: CLIENTE, is_owner: true, perms: [] }, { id: "r-ger", client_id: CLIENTE, is_owner: false, perms: ["cerebro"] }],
    members: [{ client_id: CLIENTE, user_id: DONO, role_id: "r-dono", email: "dono@exemplo.com" }, { client_id: CLIENTE, user_id: GERENTE, role_id: "r-ger", email: "gerente@exemplo.com" }],
    naya_staff: [], brain_items: [], offerings: [], onboarding_sessions: [],
  }, { failRead: opts.failRead, defaults: { onboarding_sessions: { status: "rascunho", answers: {}, authorizations: [], privacy_notice_version: null, privacy_notice_ack_by: null, privacy_notice_ack_at: null, proposal: null, applied: null, cost_micros: 0, ai_provider: null }, brain_items: { approved: true } } });
  const admin = f.client("admin") as never, user = f.client("user") as never;
  const ctx = (userId: string): Ctx => ({ admin, user, userId, client: { id: CLIENTE, slug: "academia-exemplo", name: "Academia Exemplo", segment: opts.segment ?? "academia" }, now: NOW });
  return { ...f, ctx, sessao: () => f.tables.onboarding_sessions[0] };
}
const semIA = { chat: (async () => ({ ok: true, text: "{}", provider: "x", model: "m", costMicros: 0, ms: 1, failed: [] })) as never, runtime: async () => ({ chain: [], underBudget: true }) };

describe("notice (estado do lembrete)", () => {
  it("sem sessão e nunca aplicado: convida a começar", async () => {
    const s = await svc(); const m = montar();
    expect(await s.notice(m.ctx(DONO))).toEqual({ kind: "start" });
  });
  it("só o dono vê: gerente e gente de fora recebem null, e nada é gravado", async () => {
    const s = await svc(); const m = montar();
    expect(await s.notice(m.ctx(GERENTE))).toBeNull();
    expect(await s.notice(m.ctx("99999999-9999-4999-8999-999999999999"))).toBeNull();
    expect(m.log).toHaveLength(0); // o log do banco falso só registra escritas
  });
  it("segmento sem modelo: null", async () => {
    const s = await svc();
    expect(await s.notice(montar({ segment: "clinica" }).ctx(DONO))).toBeNull();
  });
  it("tabela ainda não aplicada, ou erro de leitura: null (o painel nunca cai por causa do lembrete)", async () => {
    const s = await svc();
    expect(await s.notice(montar({ failRead: (t) => t === "onboarding_sessions" }).ctx(DONO))).toBeNull();
    expect(await s.notice(montar({ failRead: () => true }).ctx(DONO))).toBeNull();
  });
  it("sessão em andamento: etapa, total de etapas e perguntas respondidas", async () => {
    const s = await svc(); const m = montar(); const c = m.ctx(DONO);
    await s.start(c); await s.acknowledge(c);
    const n = await s.notice(c);
    expect(n).toMatchObject({ kind: "continue", done: 0, step: 1, stepTitle: "Primeiros passos" });
    expect(n && n.kind === "continue" && n.total).toBe(41);
    for (const [id, value] of Object.entries({ S1: "funcionando", S2: "sim", S3: "sim", S4: "sim", S5: "sim" })) await s.answer(c, { kind: "triage", id, value });
    expect(await s.notice(c)).toMatchObject({ kind: "continue", step: 2, stepTitle: "A academia" });
  });
  it("proposta pronta: convida a revisar, com quantos itens já foram decididos", async () => {
    const s = await svc(); const m = montar(); const c = m.ctx(DONO);
    await s.start(c); await s.acknowledge(c);
    for (const [id, value] of Object.entries({ S1: "funcionando", S2: "sim", S3: "sim", S4: "sim", S5: "sim" })) await s.answer(c, { kind: "triage", id, value });
    await s.answer(c, { kind: "question", id: "A02", text: "Academia de bairro desde 2010" });
    await s.answer(c, { kind: "question", id: "A05", text: "Piscina aquecida" });
    await s.generate(c, semIA);
    expect(await s.notice(c)).toEqual({ kind: "review", decided: 0, total: 2 });
    await s.decideBulk(c, { action: "aprovar", ids: ["A02"] });
    expect(await s.notice(c)).toEqual({ kind: "review", decided: 1, total: 2 });
  });
  it("concluído (sessão aplicada e nenhuma aberta): mostra a data para atualizar", async () => {
    const s = await svc(); const m = montar();
    m.tables.onboarding_sessions.push({ id: "s9", client_id: CLIENTE, template_key: "academia", status: "aplicado", applied_at: "2026-10-20T10:00:00.000Z", applied: {}, proposal: {}, answers: {}, authorizations: [], updated_at: "2026-10-20T10:00:00.000Z" } as never);
    expect(await s.notice(m.ctx(DONO))).toEqual({ kind: "applied", at: "2026-10-20T10:00:00.000Z" });
  });
});

describe("OnboardingNotice (apresentação)", () => {
  const html = (state: NoticeState | null, where: "painel" | "cerebro") => renderToStaticMarkup(createElement(OnboardingNotice, { slug: "academia-exemplo", state, where }));
  it("sem estado, não desenha nada", () => {
    expect(html(null, "painel")).toBe("");
  });
  it("começar, continuar e revisar levam à tela do onboarding, no painel e no Cérebro", () => {
    for (const where of ["painel", "cerebro"] as const) {
      expect(html({ kind: "start" }, where)).toContain('href="/c/academia-exemplo/onboarding"');
      expect(html({ kind: "start" }, where)).toContain(">Começar<");
      expect(html({ kind: "continue", done: 12, total: 41, step: 3, steps: 10, stepTitle: "Planos e matrícula" }, where)).toContain("etapa 3 de 10 (Planos e matrícula) · 12 de 41 perguntas respondidas");
      expect(html({ kind: "review", decided: 4, total: 19 }, where)).toContain("4 de 19 itens decididos");
    }
  });
  it("concluído: não aparece no painel; no Cérebro oferece Atualizar, dizendo que nada é sobrescrito sem escolha", () => {
    const applied: NoticeState = { kind: "applied", at: "2026-10-20T15:00:00.000Z" };
    expect(html(applied, "painel")).toBe("");
    const h = html(applied, "cerebro");
    expect(h).toContain("aplicado</strong> em 20/10/2026");
    expect(h).toContain(">Atualizar o onboarding<");
    expect(h).toContain("sem a sua escolha");
  });
});
