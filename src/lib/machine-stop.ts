import "server-only";
import { machineStopReason, MACHINE_TRIGGERS, type MachineTrigger } from "@/lib/maquinas-rules";
import type { createAdminClient } from "@/lib/supabase/admin";

type Db = ReturnType<typeof createAdminClient>;

// Resultado do "parar quando": seguir, parar (com o motivo) ou NÃO CONSEGUIR LER. Falha de leitura nunca vira "pode enviar":
// quem chama adia a execução (com tentativas limitadas) e, esgotadas, não envia.
export type StopCheck = { kind: "go" } | { kind: "stop"; reason: string } | { kind: "unreadable"; error: string };

export const STOP_UNREADABLE_REASON = "Não foi possível conferir se o contato respondeu ou agendou; a mensagem não foi enviada.";

// "Parar quando" das máquinas personalizadas, reconferido NA HORA do envio (chat e e-mail usam esta mesma função).
// Considera só o que aconteceu DEPOIS do evento que iniciou a execução (created_at da execução): uma mensagem do
// cliente que chegou antes do evento, ou que o originou (ex.: a conversa que foi encerrada), não interrompe nada.
// "respondeu" olha mensagens recebidas em QUALQUER conversa/canal do contato (duas consultas simples: as conversas do
// contato e, nelas, as mensagens recebidas depois do evento).
export async function machineStopSkip(
  db: Db,
  run: { client_id: string; contact_id: string; created_at: string },
  stopWhen: readonly string[] | null,
  trigger: MachineTrigger,
): Promise<StopCheck> {
  const stops = stopWhen ?? [];
  if (!stops.length) return { kind: "go" };
  let repliedSinceEvent = false;
  let appointmentCreatedSinceEvent = false;
  try {
    if (stops.includes("respondeu")) {
      const { data: convs, error: convsError } = await db.from("conversations").select("id").eq("client_id", run.client_id).eq("contact_id", run.contact_id).limit(1000);
      if (convsError) return { kind: "unreadable", error: `conversas: ${convsError.message}`.slice(0, 300) };
      const ids = (convs ?? []).map((c) => c.id as string);
      if (ids.length) {
        const { data: msg, error: msgError } = await db.from("messages").select("id").eq("client_id", run.client_id).eq("direction", "in")
          .in("conversation_id", ids).gt("created_at", run.created_at).limit(1).maybeSingle();
        if (msgError) return { kind: "unreadable", error: `mensagens: ${msgError.message}`.slice(0, 300) };
        repliedSinceEvent = !!msg;
      }
    }
    if (stops.includes("agendamento_mudou") && MACHINE_TRIGGERS[trigger].source !== "agendamento") {
      const { data: appt, error: apptError } = await db.from("appointments").select("id").eq("client_id", run.client_id).eq("contact_id", run.contact_id)
        .neq("status", "cancelado").gt("created_at", run.created_at).limit(1).maybeSingle();
      if (apptError) return { kind: "unreadable", error: `agendamentos: ${apptError.message}`.slice(0, 300) };
      appointmentCreatedSinceEvent = !!appt;
    }
  } catch (e) {
    return { kind: "unreadable", error: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
  }
  const reason = machineStopReason(stopWhen, trigger, { repliedSinceEvent, appointmentCreatedSinceEvent });
  return reason ? { kind: "stop", reason } : { kind: "go" };
}
