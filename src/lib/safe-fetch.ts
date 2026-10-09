import "server-only";
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

// Busca de páginas públicas sem SSRF. O DNS é resolvido UMA vez, todos os endereços são conferidos e a conexão usa
// exatamente esses endereços (lookup fixo no socket): o servidor de nomes não tem uma segunda chance de devolver
// um IP interno entre a conferência e a conexão (DNS rebinding).

export type Addr = { address: string; family: 4 | 6 };

const v4 = (a: string): number[] | null => {
  const p = a.split(".");
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return p.map(Number);
};

// IPv4 público? Bloqueia tudo que não é de internet pública (RFC 6890 e afins).
function publicV4(o: number[]): boolean {
  const [a, b, c] = o;
  if (a === 0 || a === 10 || a === 127) return false; // "esta rede", privada, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return false; // link-local (inclui 169.254.169.254, metadados de nuvem)
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // 192.0.0.0/24 e documentação
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay (obsoleto)
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false; // teste de desempenho
  if (a === 198 && b === 51 && c === 100) return false; // documentação
  if (a === 203 && b === 0 && c === 113) return false; // documentação
  if (a >= 224) return false; // multicast, reservado e broadcast
  return true;
}

// Expande um IPv6 para 8 grupos de 16 bits (aceita "::" e IPv4 no final). null se não for IPv6 válido.
function groups6(raw: string): number[] | null {
  let s = raw.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  if (isIP(s) !== 6) return null;
  const last = s.slice(s.lastIndexOf(":") + 1);
  if (last.includes(".")) {
    const o = v4(last);
    if (!o) return null;
    s = `${s.slice(0, s.lastIndexOf(":") + 1)}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail === undefined ? [] : tail ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - h.length - t.length;
  if (fill < 0 || (tail === undefined && h.length !== 8)) return null;
  const all = [...h, ...Array(fill).fill("0"), ...t].map((x) => parseInt(x, 16));
  return all.length === 8 && all.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? all : null;
}

const embedded = (hi: number, lo: number) => [hi >> 8, hi & 255, lo >> 8, lo & 255];

// Endereço de internet pública? Só aceita IPv4/IPv6 válidos e fora de todas as faixas não públicas.
export function isPublicIp(addr: string): boolean {
  const o = v4(addr);
  if (o) return publicV4(o);
  const g = groups6(addr);
  if (!g) return false;
  const zeros5 = g.slice(0, 5).every((n) => n === 0);
  if (zeros5 && g[5] === 0xffff) return publicV4(embedded(g[6], g[7])); // ::ffff:a.b.c.d (IPv4 mapeado)
  if (g.slice(0, 6).every((n) => n === 0)) return false; // ::, ::1 e ::a.b.c.d (compatível, obsoleto)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0)) return publicV4(embedded(g[6], g[7])); // NAT64 64:ff9b::/96
  if (g[0] === 0x2002) return publicV4(embedded(g[1], g[2])); // 6to4: vale o IPv4 embutido
  if ((g[0] & 0xe000) !== 0x2000) return false; // só 2000::/3 é unicast global (fora: fc00::/7, fe80::/10, ff00::/8, ...)
  if (g[0] === 0x2001 && (g[1] < 0x200 || g[1] === 0xdb8)) return false; // Teredo, IETF 2001::/23, documentação
  if (g[0] === 0x3fff) return false; // documentação 3fff::/20
  return true;
}

// Resolve o host UMA vez e só devolve se TODOS os endereços forem públicos. Em erro, devolve a mensagem para o usuário.
export async function resolvePublic(
  raw: string,
  resolve: (host: string) => Promise<Addr[]> = async (h) => (await dnsLookup(h, { all: true })).map((a) => ({ address: a.address, family: a.family as 4 | 6 })),
): Promise<{ url: URL; addrs: Addr[] } | string> {
  let url: URL;
  try { url = new URL(raw.trim().startsWith("http") ? raw.trim() : `https://${raw.trim()}`); } catch { return "Endereço inválido."; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "Use um endereço http(s) comum.";
  const host = url.hostname.replace(/^\[|\]$/g, ""); // o URL já normaliza 0x7f.1, 2130706433 e 127.1 para 127.0.0.1
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || isIP(host)) return "Use o endereço público do site (com domínio).";
  try {
    const addrs = await resolve(host);
    if (!addrs.length || addrs.some((a) => !isPublicIp(a.address))) return "Esse endereço não é público.";
    return { url, addrs };
  } catch {
    return "Não encontrei esse site.";
  }
}

// lookup para http(s).request: devolve só os endereços já conferidos, sem consultar o DNS de novo.
export function pinnedLookup(addrs: Addr[]) {
  return (_host: string, opts: unknown, cb: (...a: unknown[]) => void) => {
    const o = (typeof opts === "object" && opts) || {};
    if ((o as { all?: boolean }).all) return cb(null, addrs.map((a) => ({ address: a.address, family: a.family })));
    cb(null, addrs[0].address, addrs[0].family);
  };
}

export type PinnedResponse = { status: number; location: string | null; contentType: string; body: string };

// GET na URL conectando apenas nos endereços conferidos (SNI e Host seguem o nome do site). Lê no máximo maxBytes.
export function getPinned(
  url: URL,
  addrs: Addr[],
  o: { timeoutMs: number; maxBytes: number; headers: Record<string, string>; request?: typeof https.request },
): Promise<PinnedResponse> {
  const lib = url.protocol === "https:" ? https : http;
  const request = o.request ?? (lib.request as typeof https.request);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        protocol: url.protocol, hostname: url.hostname, port: url.port || undefined, path: `${url.pathname}${url.search}`, method: "GET",
        headers: { ...o.headers, "Accept-Encoding": "identity" }, lookup: pinnedLookup(addrs) as never, timeout: o.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const done = () => resolve({
          status: res.statusCode ?? 0,
          location: (res.headers.location as string | undefined) ?? null,
          contentType: String(res.headers["content-type"] ?? ""),
          body: Buffer.concat(chunks).toString("utf8").slice(0, o.maxBytes),
        });
        res.on("data", (c: Buffer) => {
          chunks.push(c); size += c.length;
          if (size >= o.maxBytes) { res.destroy(); done(); }
        });
        res.on("end", done);
        res.on("error", reject);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("timeout")), o.timeoutMs);
    req.on("close", () => clearTimeout(timer));
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}
