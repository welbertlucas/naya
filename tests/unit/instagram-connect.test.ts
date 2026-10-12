// Conexão da conta do Instagram: state assinado, rota de retorno, gravação do token cifrado e isolamento entre empresas. Sem rede e sem banco real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tables: { channels: [] as Row[], secrets: [] as Row[] },
  session: { user: { id: "u1" } as { id: string } | null, client: { id: "cli-A", slug: "empresa-a" } as { id: string; slug: string } | null, perms: ["configuracoes"] as string[] },
  auth: { token: "tok-A", account: "17841400000000111" } as { token: string; account: string } | null,
  nextId: 1,
}));

// Tabela mínima: select/eq encadeados, insert, update, upsert, delete.
function table(name: "channels" | "secrets") {
  const rows = h.tables[name];
  const make = (mode: "select" | "update" | "delete", patch?: Row) => {
    const filters: [string, unknown][] = [];
    const run = () => {
      const hit = rows.filter((r) => filters.every(([k, v]) => r[k] === v));
      if (mode === "update") hit.forEach((r) => Object.assign(r, patch));
      if (mode === "delete") hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
      return hit;
    };
    const q: Record<string, unknown> = {
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      maybeSingle: async () => ({ data: run()[0] ?? null }),
      single: async () => ({ data: run()[0] ?? null }),
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(res),
    };
    return q;
  };
  return {
    select: () => make("select"),
    update: (p: Row) => make("update", p),
    delete: () => make("delete"),
    insert: (r: Row) => { const row = { id: `ch-${h.nextId++}`, ...r }; rows.push(row); return { select: () => ({ single: async () => ({ data: row }) }) }; },
    upsert: async (r: Row) => { const i = rows.findIndex((x) => x.owner_id === r.owner_id && x.name === r.name && x.client_id === r.client_id); if (i >= 0) rows[i] = r; else rows.push(r); return { error: null }; },
  };
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: "channels" | "secrets") => table(t) }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.session.user } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.session.client }) }) }) }),
    rpc: async () => ({ data: h.session.perms }),
  }),
}));
vi.mock("@/lib/core", () => ({ channelAuth: async () => h.auth }));

import { GET as callback } from "@/app/api/instagram/callback/route";
import { GET as connectRoute } from "@/app/api/instagram/connect/route";
import { connectInstagramAccount, disconnectInstagramChannel, readInstagramState, signInstagramState } from "@/lib/channels/instagram-connect";
import { instagramExchangeCode, scopeList } from "@/lib/channels/instagram";
import { decrypt } from "@/lib/secrets";

const CFG = { appId: "123", appSecret: "ig-secret", redirectUri: "https://naya.test/api/instagram/callback" };
const SAVED = { n: process.env.NAYA_SECRET, l: process.env.NAYA_LINK_SECRET, i: process.env.INSTAGRAM_APP_ID, s: process.env.INSTAGRAM_APP_SECRET, u: process.env.NEXT_PUBLIC_SITE_URL };
let fetchCalls: string[];
let account: Record<string, unknown>;

beforeEach(() => {
  process.env.NAYA_SECRET = "dGVzdGV0ZXN0ZXRlc3RldGVzdGV0ZXN0ZXRlc3RldGU="; delete process.env.NAYA_LINK_SECRET;
  process.env.INSTAGRAM_APP_ID = "123"; process.env.INSTAGRAM_APP_SECRET = "ig-secret"; process.env.NEXT_PUBLIC_SITE_URL = "https://naya.test";
  h.tables.channels.length = 0; h.tables.secrets.length = 0; h.nextId = 1;
  h.session = { user: { id: "u1" }, client: { id: "cli-A", slug: "empresa-a" }, perms: ["configuracoes"] }; h.auth = { token: "tok-A", account: "17841400000000111" };
  account = { user_id: "17841400000000111", username: "studio_a", account_type: "BUSINESS" };
  fetchCalls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url); fetchCalls.push(`${init?.method ?? "GET"} ${u.split("?")[0]}`);
    if (u.includes("api.instagram.com/oauth/access_token")) return Response.json({ data: [{ access_token: "short-tok", user_id: "999", permissions: "instagram_business_basic,instagram_business_manage_messages" }] });
    if (u.includes("/access_token")) return Response.json({ access_token: "LONG-TOKEN-SECRETO", token_type: "bearer", expires_in: 5183944 });
    if (u.includes("/me/subscribed_apps")) return Response.json({ success: true });
    if (u.includes("/me?") || u.endsWith("/me")) return Response.json(account);
    return Response.json({}, { status: 404 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const [k, v] of [["NAYA_SECRET", SAVED.n], ["NAYA_LINK_SECRET", SAVED.l], ["INSTAGRAM_APP_ID", SAVED.i], ["INSTAGRAM_APP_SECRET", SAVED.s], ["NEXT_PUBLIC_SITE_URL", SAVED.u]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

describe("state do login", () => {
  it("vai e volta com empresa e usuário; adulterado, de outra chave, vencido ou lixo são recusados", () => {
    const s = signInstagramState("empresa-a", "u1", 1_000);
    expect(readInstagramState(s, 2_000)).toEqual({ slug: "empresa-a", userId: "u1" });
    const [p, t] = s.split(".");
    const forged = Buffer.from(JSON.stringify({ s: "empresa-b", u: "u1", t: 1_000 })).toString("base64url");
    expect(readInstagramState(`${forged}.${t}`, 2_000)).toBeNull();
    expect(readInstagramState(`${p}.${t}x`, 2_000)).toBeNull();
    expect(readInstagramState(s, 1_000 + 11 * 60 * 1000)).toBeNull();
    expect(readInstagramState(s, 500)).toBeNull();
    for (const bad of [null, "", "abc", "a.b", "."]) expect(readInstagramState(bad)).toBeNull();
    process.env.NAYA_SECRET = "outra-chave-qualquer";
    expect(readInstagramState(s, 2_000)).toBeNull();
  });
});

describe("rota de início", () => {
  const start = (slug = "empresa-a") => connectRoute(new Request(`https://naya.test/api/instagram/connect?slug=${slug}`));
  it("logado com permissão: 303 para o login oficial do Instagram, com state assinado e só as permissões de mensagens", async () => {
    const r = await start();
    expect(r.status).toBe(303);
    const loc = new URL(r.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(loc.searchParams.get("scope")).toBe("instagram_business_basic,instagram_business_manage_messages");
    expect(readInstagramState(loc.searchParams.get("state"))).toEqual({ slug: "empresa-a", userId: "u1" });
    expect(loc.toString()).not.toContain("ig-secret");
  });
  it("sem login, sem acesso à empresa ou sem permissão: 403", async () => {
    h.session.user = null; expect((await start()).status).toBe(403);
    h.session.user = { id: "u1" }; h.session.client = null; expect((await start()).status).toBe(403);
    h.session.client = { id: "cli-A", slug: "empresa-a" }; h.session.perms = ["conversas"]; expect((await start()).status).toBe(403);
    expect((await start("")).status).toBe(403);
  });
});

describe("rota de retorno", () => {
  const back = (state: string | null, extra = "code=AQBx") => callback(new Request(`https://naya.test/api/instagram/callback?${extra}${state ? `&state=${encodeURIComponent(state)}` : ""}`));
  it("state válido + mesmo usuário: conecta, grava o canal da empresa e o token cifrado, e volta com aviso sem token", async () => {
    const r = await back(signInstagramState("empresa-a", "u1"));
    expect(r.status).toBe(303);
    const loc = decodeURIComponent(r.headers.get("location")!);
    expect(loc).toContain("/c/empresa-a/configuracoes/canais?aviso=");
    expect(loc).toContain("@studio_a conectado");
    expect(loc).not.toContain("LONG-TOKEN");
    expect(h.tables.channels).toHaveLength(1);
    expect(h.tables.channels[0]).toMatchObject({ client_id: "cli-A", kind: "instagram", external_id: "17841400000000111", status: "conectado", name: "@studio_a" });
    const secret = h.tables.secrets[0];
    expect(secret).toMatchObject({ client_id: "cli-A", owner_kind: "channel", owner_id: h.tables.channels[0].id, name: "bot_token" });
    expect(String(secret.value_enc)).not.toContain("LONG-TOKEN");
    expect(decrypt(String(secret.value_enc))).toBe("LONG-TOKEN-SECRETO");
    expect(JSON.stringify(h.tables.channels)).not.toContain("LONG-TOKEN");
    expect(fetchCalls).toContain("POST https://graph.instagram.com/v25.0/me/subscribed_apps");
  });
  it("state ausente/forjado: 400; usuário diferente do que começou: 403; sem permissão: 403; nada é gravado", async () => {
    expect((await back(null)).status).toBe(400);
    expect((await back("forjado.abc")).status).toBe(400);
    expect((await back(signInstagramState("empresa-a", "outro-usuario"))).status).toBe(403);
    h.session.perms = []; expect((await back(signInstagramState("empresa-a", "u1"))).status).toBe(403);
    h.session.perms = ["configuracoes"]; h.session.user = null; expect((await back(signInstagramState("empresa-a", "u1"))).status).toBe(403);
    expect(h.tables.channels).toHaveLength(0);
    expect(fetchCalls).toHaveLength(0);
  });
  it("state da empresa A usado por quem só enxerga a empresa B: 403 (slug do state não bate com a sessão)", async () => {
    h.session.client = null; // RLS: usuário não vê a empresa do state
    expect((await back(signInstagramState("empresa-a", "u1"))).status).toBe(403);
    expect(h.tables.channels).toHaveLength(0);
  });
  it("login negado/cancelado: volta com aviso e não grava nada", async () => {
    const r = await back(signInstagramState("empresa-a", "u1"), "error=access_denied&error_reason=user_denied");
    expect(r.status).toBe(303);
    expect(decodeURIComponent(r.headers.get("location")!)).toContain("cancelada");
    expect(h.tables.channels).toHaveLength(0);
  });
});

describe("connectInstagramAccount", () => {
  it("ISOLAMENTO: conta já conectada em outra empresa é recusada e nada muda", async () => {
    h.tables.channels.push({ id: "ch-X", client_id: "cli-B", kind: "instagram", external_id: "17841400000000111", status: "conectado" });
    const r = await connectInstagramAccount(CFG, "cli-A", "code");
    expect(r).toEqual({ ok: false, message: "Essa conta do Instagram já está conectada em outra empresa." });
    expect(h.tables.channels).toHaveLength(1);
    expect(h.tables.channels[0].client_id).toBe("cli-B");
    expect(h.tables.secrets).toHaveLength(0);
  });
  it("reconectar a mesma conta na mesma empresa reaproveita o canal e troca o token", async () => {
    h.tables.channels.push({ id: "ch-X", client_id: "cli-A", kind: "instagram", external_id: "17841400000000111", status: "desconectado" });
    expect((await connectInstagramAccount(CFG, "cli-A", "code")).ok).toBe(true);
    expect(h.tables.channels).toHaveLength(1);
    expect(h.tables.channels[0]).toMatchObject({ id: "ch-X", status: "conectado" });
    expect(h.tables.secrets).toHaveLength(1);
  });
  it("conta pessoal, permissão faltando ou Meta recusando: mensagem clara, nada gravado", async () => {
    account = { user_id: "17841400000000111", username: "pessoal", account_type: "PERSONAL" };
    expect((await connectInstagramAccount(CFG, "cli-A", "c"))).toMatchObject({ ok: false, message: expect.stringContaining("não é profissional") });
    expect(h.tables.channels).toHaveLength(0);
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => String(url).includes("oauth/access_token")
      ? Response.json({ data: [{ access_token: "t", user_id: "1", permissions: "instagram_business_basic" }] }) : Response.json({ access_token: "L", expires_in: 100 })));
    expect(await connectInstagramAccount(CFG, "cli-A", "c")).toMatchObject({ ok: false, message: expect.stringContaining("permissão de mensagens") });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error_message: "código usado" }, { status: 400 })));
    expect(await connectInstagramAccount(CFG, "cli-A", "c")).toMatchObject({ ok: false });
    expect(h.tables.channels).toHaveLength(0);
    expect(h.tables.secrets).toHaveLength(0);
  });
  it("a Meta devolvendo as permissões como lista (e não como texto) conecta normalmente", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("oauth/access_token")) return Response.json({ data: [{ access_token: "s", user_id: "9", permissions: ["instagram_business_basic", "instagram_business_manage_messages"] }] });
      if (u.includes("/access_token")) return Response.json({ access_token: "L", expires_in: 100 });
      return Response.json(account);
    }));
    expect(await instagramExchangeCode(CFG, "c")).toMatchObject({ ok: true, scopes: ["instagram_business_basic", "instagram_business_manage_messages"] });
  });
  it("permissões em formato inesperado não derrubam o servidor: viram lista vazia", () => {
    expect(scopeList(undefined)).toEqual([]);
    expect(scopeList(42)).toEqual([]);
    expect(scopeList(["a", 1, " b "])).toEqual(["a", "b"]);
    expect(scopeList("a, b,,c")).toEqual(["a", "b", "c"]);
  });
  it("a Meta não ligando os avisos deixa o canal em erro, e não conectado", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes("oauth/access_token")) return Response.json({ data: [{ access_token: "s", user_id: "9", permissions: "instagram_business_basic,instagram_business_manage_messages" }] });
      if (u.includes("/access_token")) return Response.json({ access_token: "L", expires_in: 100 });
      if (u.includes("subscribed_apps")) return Response.json({ error: { message: "no", code: 200 } }, { status: 400 });
      return Response.json(account);
    }));
    expect((await connectInstagramAccount(CFG, "cli-A", "c")).ok).toBe(false);
    expect(h.tables.channels[0].status).toBe("erro");
  });
});

describe("disconnectInstagramChannel", () => {
  it("apaga o token, marca desconectado e desliga os avisos; outra empresa não consegue desconectar este canal", async () => {
    h.tables.channels.push({ id: "ch-X", client_id: "cli-A", kind: "instagram", external_id: "17841400000000111", status: "conectado" });
    h.tables.secrets.push({ client_id: "cli-A", owner_kind: "channel", owner_id: "ch-X", name: "bot_token", value_enc: "x" });
    expect(await disconnectInstagramChannel("cli-B", "ch-X")).toBe(false);
    expect(h.tables.channels[0].status).toBe("conectado");
    expect(h.tables.secrets).toHaveLength(1);
    expect(await disconnectInstagramChannel("cli-A", "ch-X")).toBe(true);
    expect(h.tables.channels[0].status).toBe("desconectado");
    expect(h.tables.secrets).toHaveLength(0);
    expect(fetchCalls).toContain("DELETE https://graph.instagram.com/v25.0/me/subscribed_apps");
  });
});
