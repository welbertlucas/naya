// F03 (etapas 1 e final): quem pode EXECUTAR as funções SECURITY DEFINER. Não testa o corpo das funções (outros testes fazem isso).
// Se uma função nova for criada sem revoke de PUBLIC e anon, o teste "só as 6 do RLS" falha.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonRows, openDb, rejects, type TestDb } from "./db";
import { company, type Company } from "./fixtures";

let db: TestDb;
let A: Company;
let B: Company;

// Usadas pelas políticas de RLS: authenticated e service_role executam; PUBLIC e anon não (etapa final do F03).
const RLS_HELPERS = ["access_clients", "can_access", "can_see_room", "has_perm", "is_staff", "perm_clients"];
// Chamadas pelo app com a sessão do usuário: authenticated e service_role, nunca anon.
const APP_FUNCTIONS: [string, string][] = [
  ["my_name", "uuid"],
  ["my_perms", "uuid"],
  ["nps_report", "uuid, timestamp with time zone, timestamp with time zone"],
  ["set_ai_budget", "uuid, integer"],
  ["update_client_details", "uuid, jsonb"],
  ["update_client_profile", "uuid, text, text, text, text"],
];
// Gatilhos e auxiliar interna: só service_role.
const INTERNAL_FUNCTIONS: [string, string][] = [
  ["automation_runs_module_guard", ""],
  ["client_modules_audit", ""],
  ["client_modules_defaults", ""],
  ["close_reasons_defaults", ""],
  ["contacts_tags_canonical", ""],
  ["conversation_notes_author", ""],
  ["conversations_protocol", ""],
  ["invite_window_guard", ""],
  ["module_allowed", "uuid, text"],
  ["module_gate", "uuid, text, text"],
  ["module_state", "uuid, text"],
  ["nps_touchpoints_defaults", ""],
  ["referral_reward_text", "text, numeric, uuid, text"],
  ["release_email_quota", ""],
  ["reserve_email_quota", "integer, integer, integer"],
  ["team_messages_author", ""],
  ["team_rooms_department", ""],
  ["team_rooms_general", ""],
];

const can = async (role: string, name: string, args: string) =>
  (await db.query(`select has_function_privilege($1, 'public.${name}(${args})', 'execute') as ok`, [role])).rows[0].ok as boolean;
// Concessão ao pseudo-papel PUBLIC (grantee 0): é o que deixa qualquer papel executar.
const publicHas = async (name: string, args: string) =>
  (
    await db.query(
      `select exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as ok
       from pg_proc p where p.oid = 'public.${name}(${args})'::regprocedure`,
    )
  ).rows[0].ok as boolean;

beforeAll(async () => {
  db = await openDb();
  A = await company(db, "A");
  B = await company(db, "B");
}, 60000);

afterAll(async () => db?.close());

describe("Privilégios de execução (F03)", () => {
  it("funções do app: authenticated e service_role executam; PUBLIC e anon não", async () => {
    for (const [n, a] of APP_FUNCTIONS) {
      expect(await publicHas(n, a), `${n} PUBLIC`).toBe(false);
      expect(await can("anon", n, a), `${n} anon`).toBe(false);
      expect(await can("authenticated", n, a), `${n} authenticated`).toBe(true);
      expect(await can("service_role", n, a), `${n} service_role`).toBe(true);
    }
  });

  it("gatilhos e auxiliar interna: só service_role executa", async () => {
    for (const [n, a] of INTERNAL_FUNCTIONS) {
      expect(await publicHas(n, a), `${n} PUBLIC`).toBe(false);
      expect(await can("anon", n, a), `${n} anon`).toBe(false);
      expect(await can("authenticated", n, a), `${n} authenticated`).toBe(false);
      expect(await can("service_role", n, a), `${n} service_role`).toBe(true);
    }
  });

  it("as 6 funções do RLS: authenticated e service_role executam; PUBLIC e anon não", async () => {
    const sigs: [string, string][] = [
      ["is_staff", ""],
      ["access_clients", ""],
      ["perm_clients", "text"],
      ["has_perm", "uuid, text"],
      ["can_access", "uuid"],
      ["can_see_room", "uuid"],
    ];
    expect(sigs.map(([n]) => n).sort()).toEqual(RLS_HELPERS);
    for (const [n, a] of sigs) {
      expect(await publicHas(n, a), `${n} PUBLIC`).toBe(false);
      expect(await can("anon", n, a), `${n} anon`).toBe(false);
      expect(await can("authenticated", n, a), `${n} authenticated`).toBe(true);
      expect(await can("service_role", n, a), `${n} service_role`).toBe(true);
    }
  });

  it("anon não executa nenhuma função SECURITY DEFINER: função nova sem revoke faz este teste falhar", async () => {
    const rows = (
      await db.query(
        `select p.proname from pg_proc p
         where p.pronamespace = 'public'::regnamespace and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
         order by 1`,
      )
    ).rows;
    expect(rows.map((r) => r.proname)).toEqual([]);
  });

  it("visitante sem login é recusado nas funções do RLS e, por isso, nas consultas às tabelas protegidas", async () => {
    expect(await rejects(db.as("anon", "select public.is_staff()"))).toMatch(/permission denied for function is_staff/);
    expect(await rejects(db.as("anon", "select public.has_perm($1, 'conversas')", [A.id]))).toMatch(/permission denied for function has_perm/);
    expect(await rejects(db.as("anon", "select public.can_access($1)", [A.id]))).toMatch(/permission denied for function can_access/);
    expect(await anonRows(db.as("anon", "select id from conversations"))).toEqual([]);
  });

  it("as funções do RLS seguem funcionando para quem está logado (leitura da própria empresa e recusa da outra)", async () => {
    expect((await db.as({ user: A.owner }, "select public.has_perm($1, 'conversas') as ok", [A.id])).rows[0].ok).toBe(true);
    expect((await db.as({ user: A.owner }, "select public.has_perm($1, 'conversas') as ok", [B.id])).rows[0].ok).toBe(false);
    expect((await db.as({ user: A.owner }, "select public.can_access($1) as ok", [A.id])).rows[0].ok).toBe(true);
    expect((await db.as({ user: A.owner }, "select public.can_access($1) as ok", [B.id])).rows[0].ok).toBe(false);
    expect((await db.as({ user: A.owner }, "select public.is_staff() as ok")).rows[0].ok).toBe(false);
    const own = (await db.as({ user: A.owner }, "select count(*)::int as n from conversations where client_id = $1", [A.id])).rows[0].n;
    expect(Number(own)).toBeGreaterThan(0);
    expect((await db.as({ user: A.owner }, "select count(*)::int as n from conversations where client_id = $1", [B.id])).rows[0].n).toBe(0);
  });

  it("visitante sem login é recusado ao chamar as funções de escrita e de relatório", async () => {
    expect(await rejects(db.as("anon", "select public.set_ai_budget($1, 500)", [A.id]))).toMatch(/permission denied for function/);
    expect(await rejects(db.as("anon", "select public.update_client_details($1, '{\"name\":\"X\"}'::jsonb)", [A.id]))).toMatch(/permission denied for function/);
    expect(await rejects(db.as("anon", "select public.update_client_profile($1, 'X', null, null, null)", [A.id]))).toMatch(/permission denied for function/);
    expect(await rejects(db.as("anon", "select public.nps_report($1, now() - interval '1 day', now())", [A.id]))).toMatch(/permission denied for function/);
    expect(await rejects(db.as("anon", "select public.my_perms($1)", [A.id]))).toMatch(/permission denied for function/);
    expect(await rejects(db.as("anon", "select public.my_name($1)", [A.id]))).toMatch(/permission denied for function/);
  });

  it("usuário logado não executa gatilho nem auxiliar interna diretamente", async () => {
    expect(await rejects(db.as({ user: A.owner }, "select public.referral_reward_text('pontos', 10, null, null)"))).toMatch(/permission denied for function/);
    expect(await rejects(db.as({ user: A.owner }, "select public.conversations_protocol()"))).toMatch(/permission denied for function/);
  });

  it("o fluxo normal do dono continua funcionando e a outra empresa segue protegida", async () => {
    const perms = (await db.as({ user: A.owner }, "select public.my_perms($1) as p", [A.id])).rows[0].p;
    expect(perms).toContain("*");
    expect((await db.as({ user: A.owner }, "select public.my_name($1) as n", [A.id])).rows[0].n).toBe("Dona");
    await db.as({ user: A.owner }, "select public.set_ai_budget($1, 300)", [A.id]);
    await rejects(db.as({ user: A.owner }, "select public.set_ai_budget($1, 300)", [B.id]));
    await db.as({ user: A.owner }, "select public.nps_report($1, now() - interval '30 days', now())", [A.id]);
  });

  it("gatilhos seguem disparando para usuário logado mesmo sem EXECUTE direto", async () => {
    // conversations_protocol, conversation_notes_author etc. rodam por gatilho; a empresa nova já provou isso nas fixtures,
    // e aqui conferimos que criar uma conversa como dono (authenticated) continua gerando o protocolo.
    const contact = (await db.query("select id from contacts where client_id = $1 limit 1", [A.id])).rows[0]?.id;
    const channel = A.ids.channel;
    const r = await db.as({ user: A.owner }, "insert into conversations (client_id, contact_id, channel_id) values ($1, $2, $3) returning protocol", [A.id, contact, channel]);
    expect(String(r.rows[0].protocol ?? "")).not.toBe("");
  });
});
