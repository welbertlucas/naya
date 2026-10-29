import "server-only";
import { absentToday, AUSENCIA, ausenciaDays, staggered, type MemberRow } from "@/lib/evo/ausencia";
import { chunks } from "@/lib/evo/rules";
import type { createAdminClient } from "@/lib/supabase/admin";

// Cria, depois de cada leitura do EVO, uma execução (automation_runs) por aluno que ficou ausente: a máquina "Ativos sem passagem" (H5 e H6). O ENVIO é do motor das máquinas
// (processAusencia em src/lib/automations.ts), que reconfere tudo na hora. Aqui só se decide quem entra e a que horas; nunca se manda nada.
// Só entra o aluno que JÁ FEZ O PRIMEIRO CONTATO (contacts.first_contact_at: escreveu uma vez para a academia); quem nunca escreveu fica de fora e é só contado (sem_contato), para o dono saber quantos a Naya não alcança.
// Nunca lança: uma falha aqui não derruba a rodada do conector; devolve quantas execuções novas foram criadas e quantos ausentes nunca escreveram (created = -1 se não deu para ler).
type Db = ReturnType<typeof createAdminClient>;

export type AbsenceResult = { created: number; sem_contato: number };

export async function createAbsenceRuns(db: Db, c: { id: string; client_id: string; absence_since: string | null }, today: string, now: Date, rng: () => number = Math.random): Promise<AbsenceResult> {
  const none: AbsenceResult = { created: 0, sem_contato: 0 };
  try {
    const { data: machine } = await db.from("automations").select("id, active, steps").eq("client_id", c.client_id).eq("kind", "ativos_sem_passagem").eq("managed", true).maybeSingle();
    if (!machine?.active || !c.absence_since) return none;
    const days = ausenciaDays(machine.steps);
    const { data: rows, error } = await db.from("evo_members").select("contact_id, active, last_access_date, updated_at")
      .eq("connector_id", c.id).eq("client_id", c.client_id).eq("active", true).not("contact_id", "is", null).not("last_access_date", "is", null);
    if (error) return { created: -1, sem_contato: 0 };
    const members: MemberRow[] = (rows ?? []).map((r) => ({ contactId: r.contact_id as string, active: r.active as boolean | null, lastAccess: r.last_access_date as string | null, updatedAt: r.updated_at as string }));
    const everyone = absentToday(members, { today, days, since: c.absence_since, now });
    if (!everyone.length) return none;
    // Só quem já escreveu (primeiro contato registrado).
    const wrote = new Set<string>();
    for (const group of chunks(everyone.map((a) => a.contactId), 200)) {
      const { data } = await db.from("contacts").select("id").eq("client_id", c.client_id).in("id", group).not("first_contact_at", "is", null);
      for (const r of data ?? []) wrote.add(r.id as string);
    }
    const absent = everyone.filter((a) => wrote.has(a.contactId));
    const sem_contato = everyone.length - absent.length;
    if (!absent.length) return { created: 0, sem_contato };

    // Quem já tem execução desta ausência (a mesma chave) não entra de novo.
    const have = new Set<string>();
    for (const group of chunks(absent.map((a) => a.contactId), 200)) {
      const { data } = await db.from("automation_runs").select("contact_id, event_key").eq("automation_id", machine.id).in("contact_id", group).like("event_key", "ausencia:%");
      for (const r of data ?? []) have.add(`${r.contact_id}|${r.event_key}`);
    }
    const fresh = absent.filter((a) => !have.has(`${a.contactId}|${a.key}`));
    if (!fresh.length) return { created: 0, sem_contato };

    // As novas saem depois das que já estão na fila (nunca em rajada): começam no maior horário pendente, ou agora.
    const { data: last } = await db.from("automation_runs").select("due_at").eq("automation_id", machine.id).eq("status", "agendado").order("due_at", { ascending: false }).limit(1).maybeSingle();
    const start = new Date(Math.max(now.getTime(), last?.due_at ? Date.parse(last.due_at as string) + AUSENCIA.gapSecondsMin * 1000 : 0));
    const at = staggered(start, fresh.length, rng);
    const toRow = (a: (typeof fresh)[number], i: number) => ({
      client_id: c.client_id, automation_id: machine.id as string, contact_id: a.contactId, step: 0, due_at: at[i].toISOString(), status: "agendado", channel: "whatsapp", event_key: a.key,
    });
    let created = 0;
    for (const group of chunks(fresh.map((a, i) => ({ a, i })), 200)) {
      const { error: insertError } = await db.from("automation_runs").insert(group.map(({ a, i }) => toRow(a, i)));
      if (!insertError) { created += group.length; continue; }
      // Duas rodadas ao mesmo tempo: a chave única recusa a repetida; tenta uma a uma e conta só as que entraram.
      for (const { a, i } of group) {
        const { error: one } = await db.from("automation_runs").insert(toRow(a, i));
        if (!one) created++;
      }
    }
    return { created, sem_contato };
  } catch {
    return { created: -1, sem_contato: 0 };
  }
}
