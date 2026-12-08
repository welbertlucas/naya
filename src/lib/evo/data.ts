import "server-only";
import { resolveContact } from "@/lib/contact-resolve";
import { DISABLES, evoClient, FAILURE_TEXT } from "@/lib/evo/api";
import { createAbsenceRuns } from "@/lib/evo/ausencia-data";
import { BOOT_DAY_CAP, bootBudget, budgetLeft, chargeCutoff, chunks, DAY_CAP, isBootDue, isDue, localNow, toLink, type ConnectorState, type MemberInfo } from "@/lib/evo/rules";
import { runEvo, type EvoStore } from "@/lib/evo/sync";
import { decrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

// Conector EVO no servidor: escolhe os conectores com rodada vencida, reserva cada um (troca condicional, para duas rodadas do worker não rodarem juntas), lê o DNS e o
// token cifrados, roda a rodada e grava o estado e os contadores de requisições. Nunca lança: falha de um conector não derruba o worker nem os outros conectores.
type Db = ReturnType<typeof createAdminClient>;
type Row = ConnectorState & { id: string; client_id: string; endpoint_id: string; start_date: string; fallback_link: string | null; mirror_skip: number; mirror_loaded: boolean; mirror_tick_at: string | null; charge_since: string | null; absence_since: string | null; clients: { timezone: string | null } | null };
const PER_ROUND = 1; // conectores por rodada do worker (a rota tem 60 s; uma rodada do EVO leva uns 26 s, como no Itapoã em 08/12/2026)
export type EvoRoundResult = { checked: number; ran: number; failed: number; disabled: number };

export async function readEvoCreds(db: Db, clientId: string, endpointId: string): Promise<{ dns: string; token: string } | null> {
  const { data } = await db.from("secrets").select("name, value_enc").eq("client_id", clientId).eq("owner_kind", "integration").eq("owner_id", endpointId).in("name", ["evo_dns", "evo_token"]);
  try {
    const get = (n: string) => decrypt((data ?? []).find((r) => r.name === n)?.value_enc as string | undefined);
    const dns = get("evo_dns"), token = get("evo_token");
    return dns && token ? { dns, token } : null;
  } catch { return null; } // ilegível = ausente
}

const LINK_PARALLEL = 4;
const LINK_BUDGET_MS = 20_000; // a rota do worker tem 60 s: o que não couber fica para a próxima volta do espelho

export function supabaseEvoStore(db: Db, c: { client_id: string; endpoint_id: string; id: string }): EvoStore {
  const resolve = (m: MemberInfo) => resolveContact(db, c.client_id, { name: m.name, phone: m.phone, birthday: m.birthday, source: "importado", tags: ["EVO"], external: { source: "evo", id: String(m.memberId) } },
    { origin: "importacao", onStrong: "reutilizar", onPossible: "criar", actorName: "Conector EVO" }).catch(() => null);
  return {
    async knownExternalIds(ids) {
      const known = new Set<string>();
      for (const group of chunks(ids, 100)) {
        const { data } = await db.from("integration_events").select("external_id").eq("endpoint_id", c.endpoint_id).in("external_id", group);
        for (const r of data ?? []) known.add(r.external_id as string);
      }
      return known;
    },
    async resolveMember(m) {
      const r = await resolve(m);
      if (!r?.contact) return null;
      const { data } = await db.from("contacts").select("opted_out_at").eq("id", r.contact.id).eq("client_id", c.client_id).maybeSingle();
      return { id: r.contact.id, optedOut: !!data?.opted_out_at };
    },
    async insertEvent(e) {
      const { data, error } = await db.from("integration_events").insert({ client_id: c.client_id, endpoint_id: c.endpoint_id, is_test: false, ...e }).select("id").single();
      if (error || !data) return { ok: false, duplicate: error?.code === "23505" };
      return { ok: true, id: data.id as string };
    },
    async applyToList(eventId) { await db.rpc("cobranca_aplicar_aviso", { p_event: eventId }); },
    async openListMembers() {
      const { data: list } = await db.from("dispatch_lists").select("id").eq("client_id", c.client_id).eq("kind", "cobranca").eq("status", "aberta").maybeSingle();
      if (!list) return [];
      const { data } = await db.from("dispatch_items").select("contact_id, event:integration_events!dispatch_items_event_id_fkey(endpoint_id, payload)")
        .eq("client_id", c.client_id).eq("list_id", list.id).in("status", ["incluido", "removido_pelo_dono"]).limit(1000);
      const out: { memberId: number; contactId: string }[] = [];
      for (const r of (data ?? []) as unknown as { contact_id: string; event: { endpoint_id: string; payload: { evo?: { membro?: unknown } } } | null }[]) {
        const id = r.event?.endpoint_id === c.endpoint_id ? r.event.payload?.evo?.membro : null;
        if (typeof id === "number" && Number.isInteger(id) && id > 0) out.push({ memberId: id, contactId: r.contact_id });
      }
      return out;
    },
    async upsertMirror(rows, contacts) {
      const now = new Date().toISOString();
      for (const group of chunks(rows, 500)) await db.from("evo_members").upsert(group.map((m) => ({ ...m, client_id: c.client_id, connector_id: c.id, updated_at: now })), { onConflict: "connector_id,member_id" });
      for (const [memberId, contactId] of contacts) await db.from("evo_members").update({ contact_id: contactId }).eq("connector_id", c.id).eq("member_id", memberId);
    },
    // H3: pelo caminho único de contatos (resolveContact), com o mesmo nome, celular, origem e identidade externa dos devedores. Quem pediu para sair continua fora (o contato é reaproveitado, não refeito).
    async linkMembers(page) {
      const linked = new Set<number>();
      for (const group of chunks(page.map((m) => m.memberId), 200)) {
        const { data } = await db.from("evo_members").select("member_id").eq("connector_id", c.id).in("member_id", group).not("contact_id", "is", null);
        for (const r of data ?? []) linked.add(r.member_id as number);
      }
      const started = Date.now();
      let n = 0;
      for (const group of chunks(toLink(page, linked), LINK_PARALLEL)) {
        if (Date.now() - started > LINK_BUDGET_MS) break;
        await Promise.all(group.map(async (m) => {
          const r = await resolve(m);
          if (!r?.contact) return;
          const { error } = await db.from("evo_members").update({ contact_id: r.contact.id }).eq("connector_id", c.id).eq("member_id", m.memberId);
          if (!error) n++;
        }));
      }
      return n;
    },
  };
}

// Uma rodada do worker: no máximo PER_ROUND conectores com a rodada do dia vencida.
export async function processEvoConnectors(now = new Date()): Promise<EvoRoundResult> {
  const db = createAdminClient();
  const out: EvoRoundResult = { checked: 0, ran: 0, failed: 0, disabled: 0 };
  const { data, error } = await db.from("evo_connectors").select("id, client_id, endpoint_id, start_date, fallback_link, run_hour, status, last_run_date, attempts_date, attempts, last_attempt_at, req_day_date, req_day, req_month, req_month_count, mirror_skip, mirror_loaded, mirror_tick_at, charge_since, absence_since, clients!evo_connectors_client_id_fkey(timezone)").eq("status", "ativo").limit(200);
  if (error) return out; // tabela ausente (migration não aplicada) ou banco fora: nada a fazer nesta rodada
  const rows = (data ?? []) as unknown as Row[];
  const tzOf = (c: Row) => c.clients?.timezone ?? "America/Sao_Paulo";
  const due = rows.filter((c) => isDue(c, now, tzOf(c)));
  out.checked = due.length;
  for (const c of due.slice(0, PER_ROUND)) {
    const r = await runOne(db, c, now).catch(() => "falhou" as const);
    if (r === "rodou") out.ran++; else if (r === "desligado") { out.disabled++; out.failed++; } else if (r === "falhou") out.failed++;
  }
  // A rodada diária vem primeiro; sem ela nesta volta, uma passagem da carga inicial (2h30 às 5h, só o espelho).
  if (!due.length) {
    for (const c of rows.filter((x) => isBootDue(x, now, tzOf(x))).slice(0, PER_ROUND)) {
      out.checked++;
      const r = await runBoot(db, c, now).catch(() => "falhou" as const);
      if (r === "rodou") out.ran++; else if (r === "desligado") { out.disabled++; out.failed++; } else if (r === "falhou") out.failed++;
    }
  }
  return out;
}

async function runOne(db: Db, c: Row, now: Date): Promise<"rodou" | "falhou" | "desligado" | "ocupado"> {
  const tz = c.clients?.timezone ?? "America/Sao_Paulo";
  const t = localNow(now, tz);
  // Reserva: só quem ainda vê o mesmo last_attempt_at grava. Outra rodada que chegou antes já mudou o valor.
  const attempts = c.attempts_date === t.day ? c.attempts + 1 : 1;
  let claim = db.from("evo_connectors").update({ last_attempt_at: now.toISOString(), attempts_date: t.day, attempts }).eq("id", c.id).eq("status", "ativo");
  claim = c.last_attempt_at ? claim.eq("last_attempt_at", c.last_attempt_at) : claim.is("last_attempt_at", null);
  const { data: got } = await claim.select("id");
  if (!got?.length) return "ocupado";

  const off = async (reason: string) => { await db.from("evo_connectors").update({ status: "desligado", off_reason: reason, last_error: reason }).eq("id", c.id); return "desligado" as const; };
  const creds = await readEvoCreds(db, c.client_id, c.endpoint_id);
  if (!creds) return off("O DNS ou o token do EVO não podem ser lidos. Salve o token de novo.");

  let left = budgetLeft(c, now, tz, c.mirror_loaded ? DAY_CAP : BOOT_DAY_CAP);
  let used = 0;
  const api = evoClient(creds, { take: () => (left > 0 ? (left--, used++, true) : false) });
  const { data: machine } = await db.from("automations").select("active").eq("client_id", c.client_id).eq("kind", "cobranca_evo").eq("managed", true).maybeSingle();
  const chargeFrom = chargeCutoff(c.start_date, c.charge_since, !!machine?.active);
  const r = await runEvo(api, supabaseEvoStore(db, c), { startDate: c.start_date, chargeFrom, fallbackLink: c.fallback_link, today: t.day, mirrorSkip: c.mirror_skip });

  // "Ativos sem passagem" (H5 e H6): com o espelho atualizado, as execuções dos alunos que ficaram ausentes (a máquina ligada). Falha aqui não derruba a rodada.
  const ausencias = r.failure ? { created: 0, sem_contato: 0 } : await createAbsenceRuns(db, c, t.day, now);

  const sameDay = c.req_day_date === t.day, sameMonth = c.req_month === t.month;
  const patch: Record<string, unknown> = {
    req_day_date: t.day, req_day: (sameDay ? c.req_day : 0) + used, req_month: t.month, req_month_count: (sameMonth ? c.req_month_count : 0) + used,
    mirror_skip: r.mirrorSkip, ...(r.lapDone ? { mirror_loaded: true } : {}), last_result: { ausencias: ausencias.created, ausencias_sem_contato: ausencias.sem_contato, novos: r.novos, sem_celular: r.sem_celular, pagos: r.pagos, espelho: r.espelho, contatos: r.contatos, maquina: chargeFrom ? "ligada" : "desligada", requisicoes: used, completa: r.complete },
    last_error: r.failure ? FAILURE_TEXT[r.failure] + (r.failureStatus ? ` (código ${r.failureStatus})` : "") : null,
  };
  if (r.complete) Object.assign(patch, { last_run_date: t.day, last_ok_at: now.toISOString() });
  const disable = r.failure ? DISABLES[r.failure] : undefined;
  if (disable) Object.assign(patch, { status: "desligado", off_reason: disable });
  await db.from("evo_connectors").update(patch).eq("id", c.id);
  return disable ? "desligado" : r.complete ? "rodou" : "falhou";
}

// Uma passagem da carga inicial: reserva pela mirror_tick_at (não mexe nas tentativas da rodada diária), lê páginas do espelho dentro
// do teto da carga e grava contadores, onde parou e se a primeira volta terminou. Falha passageira não grava erro: a próxima passagem
// tenta de novo; só credencial e bloqueio desligam o conector, como na rodada diária.
async function runBoot(db: Db, c: Row, now: Date): Promise<"rodou" | "falhou" | "desligado" | "ocupado"> {
  const tz = c.clients?.timezone ?? "America/Sao_Paulo";
  const t = localNow(now, tz);
  let claim = db.from("evo_connectors").update({ mirror_tick_at: now.toISOString() }).eq("id", c.id).eq("status", "ativo").eq("mirror_loaded", false);
  claim = c.mirror_tick_at ? claim.eq("mirror_tick_at", c.mirror_tick_at) : claim.is("mirror_tick_at", null);
  const { data: got } = await claim.select("id");
  if (!got?.length) return "ocupado";

  const creds = await readEvoCreds(db, c.client_id, c.endpoint_id);
  if (!creds) {
    const reason = "O DNS ou o token do EVO não podem ser lidos. Salve o token de novo.";
    await db.from("evo_connectors").update({ status: "desligado", off_reason: reason, last_error: reason }).eq("id", c.id);
    return "desligado";
  }
  let left = bootBudget(c, now, tz);
  let used = 0;
  const api = evoClient(creds, { take: () => (left > 0 ? (left--, used++, true) : false) });
  const r = await runEvo(api, supabaseEvoStore(db, c), { startDate: c.start_date, chargeFrom: null, fallbackLink: c.fallback_link, today: t.day, mirrorSkip: c.mirror_skip, mirrorOnly: true });

  const sameDay = c.req_day_date === t.day, sameMonth = c.req_month === t.month;
  const patch: Record<string, unknown> = {
    req_day_date: t.day, req_day: (sameDay ? c.req_day : 0) + used, req_month: t.month, req_month_count: (sameMonth ? c.req_month_count : 0) + used,
    mirror_skip: r.mirrorSkip, ...(r.lapDone ? { mirror_loaded: true } : {}),
  };
  const disable = r.failure ? DISABLES[r.failure] : undefined;
  if (disable) Object.assign(patch, { status: "desligado", off_reason: disable, last_error: FAILURE_TEXT[r.failure!] + (r.failureStatus ? ` (código ${r.failureStatus})` : "") });
  await db.from("evo_connectors").update(patch).eq("id", c.id);
  return disable ? "desligado" : r.failure ? "falhou" : "rodou";
}

// Para a Central de avisos (E10): quantos conectores do EVO da empresa estão desligados. Nunca lança: erro de leitura (ou tabela ausente) = sem aviso.
export async function countEvoOff(clientId: string): Promise<number> {
  try {
    const { count, error } = await createAdminClient().from("evo_connectors").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("status", "desligado");
    return error ? 0 : (count ?? 0);
  } catch { return 0; }
}
