import "server-only";
import { machineStopReason, MACHINE_TRIGGERS, type MachineTrigger } from "@/lib/maquinas-rules";
import type { createAdminClient } from "@/lib/supabase/admin";

type Db = ReturnType<typeof createAdminClient>;

// "Parar quando" das máquinas personalizadas, reconferido NA HORA do envio (chat e e-mail usam esta mesma função).
// Considera só o que aconteceu DEPOIS do evento que iniciou a execução (created_at da execução): uma mensagem do
// cliente que chegou antes do evento, ou que o originou (ex.: a conversa que foi encerrada), não interrompe nada.
// "respondeu" olha mensagens recebidas em QUALQUER conversa/canal do contato. Devolve o motivo do pulo, ou null.
export async function machineStopSkip(
  db: Db,
  run: { client_id: string; contact_id: string; created_at: string },
  stopWhen: readonly string[] | null,
  trigger: MachineTrigger,
): Promise<string | null> {
  const stops = stopWhen ?? [];
  if (!stops.length) return null;
  let repliedSinceEvent = false;
  let appointmentCreatedSinceEvent = false;
  if (stops.includes("respondeu")) {
    const { data } = await db.from("messages").select("id, conversations!inner(contact_id)").eq("client_id", run.client_id).eq("direction", "in")
      .eq("conversations.contact_id", run.contact_id).gt("created_at", run.created_at).limit(1).maybeSingle();
    repliedSinceEvent = !!data;
  }
  if (stops.includes("agendamento_mudou") && MACHINE_TRIGGERS[trigger].source !== "agendamento") {
    const { data } = await db.from("appointments").select("id").eq("client_id", run.client_id).eq("contact_id", run.contact_id)
      .neq("status", "cancelado").gt("created_at", run.created_at).limit(1).maybeSingle();
    appointmentCreatedSinceEvent = !!data;
  }
  return machineStopReason(stopWhen, trigger, { repliedSinceEvent, appointmentCreatedSinceEvent });
}
