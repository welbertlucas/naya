// F44: provisionamento contra o schema REAL (PGlite com as migrações e as regras de acesso): as restrições de unicidade e a RLS decidem, não um simulado.
// O cliente do banco é um adaptador mínimo sobre db.query (service_role: ignora a RLS, como o servidor); a Evolution é simulada pelo fetch.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { evolutionDriver } from "@/lib/gateway/evolution";
import { provisionGatewayChannel } from "@/lib/gateway/provision";
import { decrypt } from "@/lib/secrets";
import { openDb, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;
beforeAll(async () => {
  vi.stubEnv("NAYA_SECRET", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="); // o CI de integração não define a chave que cifra os segredos
  db = await openDb(); A = await company(db, "A"); B = await company(db, "B"); });
afterAll(async () => { vi.unstubAllEnvs(); await db.close(); });

const ADMIN = "chave-global-do-gateway-00000001";
const config = { baseUrl: "http://gateway-privado.local:8080", adminKey: ADMIN, webhookBase: "https://naya.test" };

function adapter(): never {
  const ident = (s: string) => { if (!/^[a-z_]+$/.test(s)) throw new Error("identificador inválido"); return `"${s}"`; };
  const val = (v: unknown) => (v && typeof v === "object" ? JSON.stringify(v) : v);
  const from = (table: string) => {
    const st = { op: "select", payload: {} as Record<string, unknown>, conflict: "", ignore: false, where: [] as string[], params: [] as unknown[], order: "" };
    const add = (col: string, op: string, v: unknown) => { st.params.push(v); st.where.push(`${ident(col)} ${op} $${st.params.length}`); };
    const exec = async () => {
      if (st.op === "insert" || st.op === "upsert") {
        const cols = Object.keys(st.payload), params = cols.map((c) => val(st.payload[c]));
        const upd = cols.filter((c) => !st.conflict.split(",").includes(c)).map((c) => `${ident(c)} = excluded.${ident(c)}`).join(", ");
        const sql = `insert into ${ident(table)} (${cols.map(ident).join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`
          + (st.op === "upsert" ? ` on conflict (${st.conflict.split(",").map(ident).join(", ")}) ${st.ignore ? "do nothing" : `do update set ${upd}`}` : "");
        try { await db.query(sql, params); return { data: [], error: null }; } catch (e) { return { data: [], error: { code: String((e as { code?: string }).code ?? "XX000") } }; }
      }
      const sql = `select * from ${ident(table)}${st.where.length ? ` where ${st.where.join(" and ")}` : ""}${st.order ? ` order by ${ident(st.order)}` : ""}`;
      return { data: (await db.query(sql, st.params)).rows, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q, insert: (p: Record<string, unknown>) => { st.op = "insert"; st.payload = p; return q; },
      upsert: (p: Record<string, unknown>, o: { onConflict: string; ignoreDuplicates?: boolean }) => { st.op = "upsert"; st.payload = p; st.conflict = o.onConflict; st.ignore = !!o.ignoreDuplicates; return q; },
      eq: (c: string, v: unknown) => { add(c, "=", v); return q; },
      in: (c: string, v: unknown[]) => { st.params.push(v); st.where.push(`${ident(c)} = any($${st.params.length})`); return q; },
      order: (c: string) => { st.order = c; return q; },
      maybeSingle: async () => { const r = await exec(); return { data: r.data[0] ?? null, error: r.error }; },
      then: (ok: (v: unknown) => unknown) => exec().then(ok),
    };
    return q;
  };
  return { from } as never;
}

let remote: Map<string, string>; // instância -> token
beforeEach(() => {
  remote = new Map();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname, key = String((init.headers as Record<string, string>).apikey), name = path.split("/").pop()!;
    if (path === "/instance/create") { const b = JSON.parse(String(init.body)); remote.set(b.instanceName, b.token); return Response.json({}, { status: 201 }); }
    if (remote.get(name) !== key) return Response.json({}, { status: 404 });
    return path.startsWith("/webhook/set/") ? Response.json({}, { status: 201 }) : Response.json({ instance: { state: "close" } });
  });
});

const count = async (sql: string, p: unknown[]) => Number((await db.query(sql, p)).rows[0].n);
const run = (c: Company) => provisionGatewayChannel(adapter(), { clientId: c.id, config }, evolutionDriver);

describe("provisionamento no banco real", () => {
  it("grava canal, gateway_instances e as duas credenciais na empresa certa; a segunda execução não duplica", async () => {
    const a = await run(A), again = await run(A);
    if (!a.ok || !again.ok) throw new Error(JSON.stringify([a, again]));
    expect(again.channelId).toBe(a.channelId);
    expect(await count("select count(*)::int n from channels where client_id = $1 and kind = 'whatsapp_gateway'", [A.id])).toBe(1);
    expect(await count("select count(*)::int n from gateway_instances where client_id = $1 and channel_id = $2 and instance_name = $3 and status = 'desconectado'", [A.id, a.channelId, a.instanceName])).toBe(1);
    expect(await count("select count(*)::int n from secrets where client_id = $1 and owner_kind = 'channel' and owner_id = $2 and name in ('bot_token','webhook_secret')", [A.id, a.channelId])).toBe(2);
    const creds = JSON.parse(decrypt(String((await db.query("select value_enc from secrets where owner_id = $1 and name = 'bot_token'", [a.channelId])).rows[0].value_enc)) ?? "");
    expect(remote.get(a.instanceName)).toBe(creds.token);
  });
  it("duas empresas: cada uma com o seu; nada da B aponta para a A", async () => {
    const a = await run(A), b = await run(B);
    if (!a.ok || !b.ok) throw new Error("falhou");
    expect(a.channelId).not.toBe(b.channelId);
    expect(await count("select count(*)::int n from gateway_instances where client_id = $1 and channel_id = $2", [B.id, a.channelId])).toBe(0);
    expect(await count("select count(*)::int n from secrets where client_id = $1 and owner_id = $2", [B.id, a.channelId])).toBe(0);
    expect(await count("select count(*)::int n from secrets where client_id = $1 and owner_id = $2", [A.id, b.channelId])).toBe(0);
  });
  it("duas chamadas simultâneas na empresa C: as restrições do banco deixam um só canal, uma instância e um par de credenciais", async () => {
    const C = await company(db, "C");
    const [x, y] = await Promise.all([run(C), run(C)]);
    expect(x.ok && y.ok).toBe(true);
    expect(await count("select count(*)::int n from channels where client_id = $1 and kind = 'whatsapp_gateway'", [C.id])).toBe(1);
    expect(await count("select count(*)::int n from gateway_instances where client_id = $1 and instance_name like 'naya-%'", [C.id])).toBe(1); // a empresa de fixture já traz uma instância própria
    expect(await count("select count(*)::int n from secrets where client_id = $1 and owner_kind = 'channel' and name in ('bot_token','webhook_secret') and owner_id in (select channel_id from gateway_instances where instance_name like 'naya-%')", [C.id])).toBe(2);
    expect(remote.size).toBe(1);
  });
  it("RLS: cada dono lê só a instância da própria empresa; ninguém lê as credenciais pela sessão", async () => {
    const n = async (user: string, sql: string, p: unknown[]) => Number((await db.as({ user }, sql, p)).rows[0].n);
    expect(await n(A.owner, "select count(*)::int n from gateway_instances where client_id = $1", [A.id])).toBeGreaterThan(0);
    expect(await n(A.owner, "select count(*)::int n from gateway_instances where client_id = $1", [B.id])).toBe(0);
    expect(await n(B.owner, "select count(*)::int n from gateway_instances where client_id = $1", [A.id])).toBe(0);
    for (const who of [A.owner, B.owner]) {
      const r = await db.as({ user: who }, "select count(*)::int n from secrets", []).then((x) => Number(x.rows[0].n), () => 0); // sem permissão ou sem linhas: nunca vê
      expect(r).toBe(0);
    }
  });
  it("o canal criado é do tipo gateway, sem janela de conexão aberta (desconectado) e com external_id único por canal", async () => {
    const rows = (await db.query("select kind, status, external_id, id from channels where client_id = $1 and kind = 'whatsapp_gateway'", [A.id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "whatsapp_gateway", status: "desconectado", external_id: `gw-${A.id}` });
  });
});
