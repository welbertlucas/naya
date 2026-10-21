// A página pública da pesquisa personalizada (/p/[token]) é aberta pelo cliente final, sem login, como /pesquisa e /q.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createServerClient = vi.fn();
beforeEach(() => {
  vi.resetModules();
  createServerClient.mockReset().mockReturnValue({ auth: { getClaims: async () => ({ data: null }) } });
  vi.doMock("@supabase/ssr", () => ({ createServerClient }));
});
const call = async (path: string) => {
  const { proxy } = await import("@/proxy");
  return proxy(new NextRequest(`https://app.exemplo${path}`));
};
const TOKEN = "a".repeat(64);

describe("proxy: rotas públicas de pesquisa", () => {
  it("/p/[token] abre sem login", async () => {
    const res = await call(`/p/${TOKEN}`);
    expect(res.headers.get("location")).toBeNull();
  });
  it("as outras páginas públicas de coleta seguem abertas", async () => {
    for (const path of [`/pesquisa/${TOKEN}`, `/q/${TOKEN}`, "/agendar/empresa"]) expect((await call(path)).headers.get("location"), path).toBeNull();
  });
  it("o painel e as telas de empresa continuam exigindo login (o prefixo não vaza para /painel nem /privacidade)", async () => {
    for (const path of ["/painel", "/c/empresa/conversas", "/p"]) {
      const res = await call(path);
      expect(res.headers.get("location"), path).toContain("/login");
    }
  });
});
