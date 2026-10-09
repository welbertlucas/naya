import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// F23-A: busca de sites do Cérebro sem SSRF nem DNS rebinding. Sem DNS nem site real: o DNS é simulado e o único
// socket é um servidor local em 127.0.0.1.
const dns = vi.hoisted(() => ({ lookup: vi.fn() }));
const getPinnedMock = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: dns.lookup }));

import { getPinned, isPublicIp, pinnedLookup, resolvePublic, type Addr } from "@/lib/safe-fetch";

const PUB: Addr = { address: "93.184.216.34", family: 4 };

describe("isPublicIp", () => {
  it.each([
    "93.184.216.34", "8.8.8.8", "1.1.1.1", "172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "2606:4700:4700::1111", "2001:4860:4860::8888",
  ])("aceita %s", (ip) => expect(isPublicIp(ip)).toBe(true));

  it.each([
    "127.0.0.1", "127.255.255.254", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", // loopback e privados
    "169.254.169.254", "169.254.0.1", // link-local e metadados de nuvem
    "100.64.0.1", "100.127.255.255", // CGNAT
    "192.0.0.1", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", // reservados e documentação
    "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.255", // multicast, reservado, broadcast
    "::", "::1", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "2001:db8::1", "2001::1", // IPv6 não público
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "::ffff:100.64.0.1", "0:0:0:0:0:ffff:192.168.0.1", // IPv4 mapeado
    "::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::1", "2002:a9fe:a9fe::", // compatível, NAT64 e 6to4 com IPv4 interno
    "lixo", "", "999.1.1.1", "1.2.3", "::ffff:1.2.3", // não é IP
  ])("bloqueia %s", (ip) => expect(isPublicIp(ip)).toBe(false));

  it("IPv4 mapeado em IPv6 público continua público", () => expect(isPublicIp("::ffff:93.184.216.34")).toBe(true));
});

describe("resolvePublic", () => {
  beforeEach(() => dns.lookup.mockReset());

  it.each([
    "http://127.0.0.1/", "http://127.1/", "http://0x7f.0.0.1/", "http://2130706433/", "http://017700000001/", "http://[::1]/", "http://[::ffff:7f00:1]/",
    "http://169.254.169.254/latest/meta-data", "http://100.64.0.1/", "http://localhost/", "http://app.local/", "http://db.internal/",
  ])("recusa o endereço direto ou nome interno %s sem consultar o DNS", async (u) => {
    expect(await resolvePublic(u)).toBe("Use o endereço público do site (com domínio).");
    expect(dns.lookup).not.toHaveBeenCalled();
  });

  it("recusa quando QUALQUER resposta do DNS é interna (mistura pública + privada)", async () => {
    dns.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }, { address: "::ffff:127.0.0.1", family: 6 }]);
    expect(await resolvePublic("https://misto.test")).toBe("Esse endereço não é público.");
  });

  it.each([["127.0.0.1", 4], ["100.64.1.1", 4], ["169.254.169.254", 4], ["::ffff:127.0.0.1", 6], ["fd00::1", 6]] as const)(
    "recusa um nome que resolve para %s", async (address, family) => {
      dns.lookup.mockResolvedValue([{ address, family }]);
      expect(await resolvePublic("https://interno.test")).toBe("Esse endereço não é público.");
    });

  it("erro de DNS e resposta vazia", async () => {
    dns.lookup.mockRejectedValue(new Error("ENOTFOUND"));
    expect(await resolvePublic("https://naoexiste.test")).toBe("Não encontrei esse site.");
    dns.lookup.mockResolvedValue([]);
    expect(await resolvePublic("https://vazio.test")).toBe("Esse endereço não é público.");
  });

  it("endereço inválido, protocolo e credenciais", async () => {
    expect(await resolvePublic("http://")).toBe("Endereço inválido.");
    expect(await resolvePublic("httpx://exemplo.test")).toBe("Use um endereço http(s) comum.");
    expect(await resolvePublic("https://u:p@exemplo.test")).toBe("Use um endereço http(s) comum.");
  });

  it("site público: devolve a URL (https por padrão) e os endereços conferidos, resolvendo o DNS uma vez", async () => {
    dns.lookup.mockResolvedValue([{ address: PUB.address, family: 4 }]);
    const r = await resolvePublic("exemplo.test/pagina");
    expect(typeof r).toBe("object");
    if (typeof r === "string") return;
    expect(r.url.href).toBe("https://exemplo.test/pagina");
    expect(r.addrs).toEqual([PUB]);
    expect(dns.lookup).toHaveBeenCalledTimes(1);
  });
});

describe("a conexão usa o IP conferido (DNS rebinding)", () => {
  beforeEach(() => dns.lookup.mockReset());

  it("o DNS devolve público na conferência e interno na segunda consulta: o socket só recebe o público e o DNS não é consultado de novo", async () => {
    dns.lookup.mockResolvedValueOnce([{ address: PUB.address, family: 4 }]).mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const r = await resolvePublic("https://rebind.test");
    if (typeof r === "string") throw new Error(r);
    let seen: { lookup?: (...a: unknown[]) => void } = {};
    const fake = ((opts: typeof seen, cb: (res: unknown) => void) => {
      seen = opts; void cb;
      const req = { on: () => req, end: () => undefined, destroy: () => undefined } as never;
      return req;
    }) as never;
    void getPinned(r.url, r.addrs, { timeoutMs: 50, maxBytes: 10, headers: {}, request: fake }).catch(() => undefined);
    // O que o socket usaria para achar o endereço do host: com e sem `all` (autoSelectFamily).
    const all = await new Promise((ok) => seen.lookup!("rebind.test", { all: true }, (_e: unknown, v: unknown) => ok(v)));
    const one = await new Promise<unknown[]>((ok) => seen.lookup!("rebind.test", {}, (_e: unknown, a: unknown, f: unknown) => ok([a, f])));
    expect(all).toEqual([PUB]);
    expect(one).toEqual([PUB.address, 4]);
    expect(dns.lookup).toHaveBeenCalledTimes(1); // nenhuma segunda consulta: o IP interno nunca aparece
  });

  it("pinnedLookup sozinho: entrega só os endereços conferidos", async () => {
    const lk = pinnedLookup([PUB, { address: "2606:4700:4700::1111", family: 6 }]);
    expect(await new Promise((ok) => lk("x", { all: true }, (_e: unknown, v: unknown) => ok(v)))).toHaveLength(2);
  });
});

describe("getPinned em socket real (servidor local)", () => {
  let server: http.Server; let port: number; const hits: { host?: string; path?: string }[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      hits.push({ host: req.headers.host, path: req.url });
      if (req.url === "/grande") { res.writeHead(200, { "content-type": "text/html" }); res.end("a".repeat(3_000_000)); }
      else if (req.url === "/trava") { /* nunca responde */ }
      else if (req.url === "/vai") { res.writeHead(302, { location: "http://127.0.0.1/segredo" }); res.end(); }
      else { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end("<title>Oi</title>olá"); }
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => { server.closeAllConnections(); server.close(); });

  it("conecta no IP fixado mesmo com um nome que o DNS não conhece, e o Host continua sendo o nome do site", async () => {
    // "nome-que-nao-existe.invalid" nunca resolveria: só chega ao servidor porque o lookup fixo entrega 127.0.0.1.
    const r = await getPinned(new URL(`http://nome-que-nao-existe.invalid:${port}/ola?x=1`), [{ address: "127.0.0.1", family: 4 }], { timeoutMs: 2000, maxBytes: 1000, headers: { "User-Agent": "t" } });
    expect(r.status).toBe(200);
    expect(r.contentType).toContain("text/html");
    expect(r.body).toContain("olá");
    expect(hits.at(-1)).toEqual({ host: `nome-que-nao-existe.invalid:${port}`, path: "/ola?x=1" });
  });

  it("não segue redirecionamento sozinho e devolve o Location", async () => {
    const r = await getPinned(new URL(`http://x.invalid:${port}/vai`), [{ address: "127.0.0.1", family: 4 }], { timeoutMs: 2000, maxBytes: 1000, headers: {} });
    expect(r.status).toBe(302);
    expect(r.location).toBe("http://127.0.0.1/segredo");
  });

  it("respeita o limite de tamanho da resposta", async () => {
    const r = await getPinned(new URL(`http://x.invalid:${port}/grande`), [{ address: "127.0.0.1", family: 4 }], { timeoutMs: 5000, maxBytes: 2_000_000, headers: {} });
    expect(r.body.length).toBe(2_000_000);
  });

  it("tempo esgotado rejeita", async () => {
    await expect(getPinned(new URL(`http://x.invalid:${port}/trava`), [{ address: "127.0.0.1", family: 4 }], { timeoutMs: 150, maxBytes: 1000, headers: {} })).rejects.toThrow();
  });
});

describe("fetchSiteText (fluxo do Cérebro)", () => {
  beforeEach(() => { dns.lookup.mockReset(); getPinnedMock.mockReset(); vi.resetModules(); });

  async function load() {
    vi.doMock("@/lib/safe-fetch", async (orig) => ({ ...(await orig<typeof import("@/lib/safe-fetch")>()), getPinned: getPinnedMock }));
    vi.doMock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
    vi.doMock("@/lib/brain", () => ({ SECTIONS: [] }));
    return (await import("@/lib/brain-data")).fetchSiteText;
  }
  const html = (over: object = {}) => ({ status: 200, location: null, contentType: "text/html", body: "<title>Academia</title><p>Aulas às 7h</p>", ...over });

  it("site público: devolve título e texto, conectando nos endereços conferidos", async () => {
    dns.lookup.mockResolvedValue([{ address: PUB.address, family: 4 }]);
    getPinnedMock.mockResolvedValue(html());
    const fetchSiteText = await load();
    expect(await fetchSiteText("academia.test")).toEqual({ title: "Academia", text: "Academia Aulas às 7h" });
    expect(getPinnedMock.mock.calls[0][1]).toEqual([PUB]);
  });

  it("redirecionamento para endereço privado é recusado e nunca conectado", async () => {
    dns.lookup.mockImplementation(async (h: string) => (h === "academia.test" ? [{ address: PUB.address, family: 4 }] : [{ address: "169.254.169.254", family: 4 }]));
    getPinnedMock.mockResolvedValueOnce(html({ status: 302, location: "https://metadados.test/x" }));
    const fetchSiteText = await load();
    expect(await fetchSiteText("academia.test")).toEqual({ error: "Esse endereço não é público." });
    expect(getPinnedMock).toHaveBeenCalledTimes(1);
  });

  it("redirecionamento para IP direto é recusado", async () => {
    dns.lookup.mockResolvedValue([{ address: PUB.address, family: 4 }]);
    getPinnedMock.mockResolvedValueOnce(html({ status: 301, location: "http://[::ffff:7f00:1]/" }));
    const fetchSiteText = await load();
    expect(await fetchSiteText("academia.test")).toEqual({ error: "Use o endereço público do site (com domínio)." });
  });

  it("cada salto resolve o DNS de novo e conecta nos endereços dele; passa de 3 redirecionamentos: erro", async () => {
    dns.lookup.mockResolvedValue([{ address: PUB.address, family: 4 }]);
    getPinnedMock.mockResolvedValue(html({ status: 302, location: "https://outro.test/" }));
    const fetchSiteText = await load();
    expect(await fetchSiteText("academia.test")).toEqual({ error: "O site redirecionou vezes demais." });
    expect(getPinnedMock).toHaveBeenCalledTimes(4);
    expect(dns.lookup).toHaveBeenCalledTimes(5); // 1 inicial + 4 redirecionamentos conferidos
  });

  it("erros do site, tipo de conteúdo, DNS e tempo esgotado mantêm as mensagens de antes", async () => {
    dns.lookup.mockResolvedValue([{ address: PUB.address, family: 4 }]);
    const fetchSiteText = await load();
    getPinnedMock.mockResolvedValueOnce(html({ status: 500 }));
    expect(await fetchSiteText("a.test")).toEqual({ error: "O site respondeu com erro 500." });
    getPinnedMock.mockResolvedValueOnce(html({ contentType: "application/pdf" }));
    expect(await fetchSiteText("a.test")).toEqual({ error: "Esse endereço não é uma página de texto." });
    getPinnedMock.mockRejectedValueOnce(new Error("timeout"));
    expect(await fetchSiteText("a.test")).toEqual({ error: "Não consegui abrir o site (tempo esgotado)." });
    dns.lookup.mockRejectedValueOnce(new Error("ENOTFOUND"));
    expect(await fetchSiteText("b.test")).toEqual({ error: "Não encontrei esse site." });
  });
});
