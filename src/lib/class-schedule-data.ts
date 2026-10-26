import "server-only";
import { createClient } from "@/lib/supabase/server";

// Grade de aulas da empresa (tabelas class_sessions e class_schedule_confirmations, migração 20261214000017). Leitura tolerante: sem as tabelas (migração ainda não aplicada)
// ou com erro, devolve `available: false` e a Naya responde como antes.
export type ClassSession = { id: string; modality_id: string; weekday: number; start_time: string; end_time: string; instructor: string | null; note: string | null; active: boolean };
type Db = Awaited<ReturnType<typeof createClient>>;

export async function loadClassSchedule(clientId: string, db?: Db): Promise<{ available: boolean; sessions: ClassSession[]; confirmedAt: string | null }> {
  try {
    const supabase = db ?? await createClient();
    const [{ data, error }, { data: conf }] = await Promise.all([
      supabase.from("class_sessions").select("id, modality_id, weekday, start_time, end_time, instructor, note, active").eq("client_id", clientId).order("weekday").order("start_time"),
      supabase.from("class_schedule_confirmations").select("confirmed_at").eq("client_id", clientId).maybeSingle(),
    ]);
    if (error) return { available: false, sessions: [], confirmedAt: null };
    return { available: true, sessions: (data ?? []) as ClassSession[], confirmedAt: (conf as { confirmed_at: string } | null)?.confirmed_at ?? null };
  } catch {
    return { available: false, sessions: [], confirmedAt: null };
  }
}
