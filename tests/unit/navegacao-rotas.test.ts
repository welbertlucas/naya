// Endereços antigos continuam funcionando depois de mover o E-mail de Configurações para Marketing Digital.
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("redirects de navegação", () => {
  it("/configuracoes/email (e tudo dentro) vai para /campanhas/email-marketing", async () => {
    const list = await nextConfig.redirects!();
    const r = list.find((x) => x.source === "/c/:slug/configuracoes/email/:path*");
    expect(r?.destination).toBe("/c/:slug/campanhas/email-marketing/:path*");
    expect(r?.permanent).toBe(false);
  });
  it("os redirects antigos continuam", async () => {
    const sources = (await nextConfig.redirects!()).map((x) => x.source);
    for (const s of ["/c/:slug/resumo", "/c/:slug/clientes/:path*", "/c/:slug/indicacoes/:path*", "/c/:slug/automacoes/:path*"]) expect(sources).toContain(s);
  });
});
