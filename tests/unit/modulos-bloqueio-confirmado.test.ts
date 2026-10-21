// Página pública "agendamento confirmado": com a Agenda desligada deixa de existir (404), como o próprio agendamento online.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ allowed: true, calls: [] as unknown[][] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/lib/brand-kit", () => ({ brandFontsHref: () => null, brandVars: () => ({}) }));
vi.mock("@/lib/brand-kit-data", () => ({ getBrand: async () => ({}) }));
vi.mock("@/lib/module-access-data", () => ({ moduleAllowed: async (...a: unknown[]) => { h.calls.push(a); return h.allowed; } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q, eq: () => q, gte: () => q,
        maybeSingle: async () => ({ data: { starts_at: new Date().toISOString(), client_id: "c1", source: "online", status: "marcado", created_at: new Date().toISOString(), offerings: { name: "Corte" }, professionals: { name: "Ana" }, clients: { name: "Studio", slug: "studio" } } }),
      };
      return q;
    },
  }),
}));

const ID = "11111111-1111-4111-8111-111111111111";
const render = async () => { const { default: Page } = await import("@/app/agendar/[slug]/confirmado/[id]/page"); return Page({ params: Promise.resolve({ slug: "studio", id: ID }) } as never); };
beforeEach(() => { h.allowed = true; h.calls = []; });

describe("agendamento confirmado e o módulo Agenda", () => {
  it("módulo permitido: a página abre", async () => {
    await expect(render()).resolves.toBeTruthy();
    expect(h.calls).toEqual([["c1", "agenda", "booking:confirmado"]]);
  });
  it("módulo bloqueado: 404", async () => {
    h.allowed = false;
    await expect(render()).rejects.toThrow("NOT_FOUND");
  });
});
