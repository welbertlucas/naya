import "server-only";
import { isInbound } from "@/lib/inbound-failures";
import { createAdminClient } from "@/lib/supabase/admin";

// F10: pendências ABANDONADAS da fila de entradas (status 'desistiu': o reprocesso desistiu). A tabela só abre para o service_role, então toda leitura e gravação daqui
// filtra pela empresa que a tela/ação já conferiu (nunca pelo navegador). Tudo tolera a tabela ausente (devolve vazio).
export const ABANDONED_WINDOW_DAYS = 30; // o aviso some sozinho depois disso
const since = () => new Date(Date.now() - ABANDONED_WINDOW_DAYS * 86400000).toISOString();

export async function countAbandonedInbound(clientId: string): Promise<number> {
  const { count, error } = await createAdminClient().from("inbound_failures").select("id", { count: "exact", head: true })
    .eq("client_id", clientId).eq("status", "desistiu").gte("created_at", since());
  return error ? 0 : (count ?? 0);
}

export type AbandonedInbound = { id: string; at: string; channel: string; name: string | null; phone: string | null; kind: string; text: string; error: string | null; attempts: number };

export async function listAbandonedInbound(clientId: string): Promise<AbandonedInbound[]> {
  const db = createAdminClient();
  const { data, error } = await db.from("inbound_failures").select("id, channel_id, payload, error, attempts, created_at")
    .eq("client_id", clientId).eq("status", "desistiu").gte("created_at", since()).order("created_at", { ascending: false }).limit(100);
  if (error || !data?.length) return [];
  const { data: chans } = await db.from("channels").select("id, kind").eq("client_id", clientId).in("id", [...new Set(data.map((r) => r.channel_id as string))]);
  const kind = new Map((chans ?? []).map((c) => [c.id as string, c.kind as string]));
  return data.map((r) => {
    const m = isInbound(r.payload) ? r.payload : null;
    return {
      id: r.id as string, at: r.created_at as string, channel: kind.get(r.channel_id as string) ?? "", name: m?.from.name ?? null, phone: m?.from.phone ?? null,
      kind: m?.kind ?? "texto", text: (m?.text ?? "").slice(0, 400), error: (r.error as string | null) ?? null, attempts: r.attempts as number,
    };
  });
}

// "Já tratei": a equipe respondeu por fora. Encerra a pendência e apaga o texto do cliente guardado (LGPD). Só mexe em linha 'desistiu' DESTA empresa.
export async function markAbandonedHandled(clientId: string, id: string): Promise<boolean> {
  const { data } = await createAdminClient().from("inbound_failures")
    .update({ status: "resolvida", resolved_at: new Date().toISOString(), payload: {} })
    .eq("id", id).eq("client_id", clientId).eq("status", "desistiu").select("id");
  return (data ?? []).length > 0;
}
