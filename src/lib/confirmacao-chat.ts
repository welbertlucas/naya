import "server-only";
import { type ConfirmacaoAsk, isPlainConfirm, readConfirmacaoAsk } from "@/lib/confirmacao-chat-rules";
import { createAdminClient } from "@/lib/supabase/admin";

type Db = ReturnType<typeof createAdminClient>;

export type ConfirmedAppointment = { startsAt: string; service: string | null; timezone: string | null };

// Única regra para confirmar presença pela conversa (com a IA ou com atendente humano): o agendamento é da empresa e do contato da conversa,
// ainda está marcado/confirmado e não começou. Confirma pela função do banco (histórico e regras de sempre); repetir "confirmo" não muda nada.
export async function confirmAppointment(db: Db, clientId: string, contactId: string, appointmentId: string): Promise<ConfirmedAppointment | null> {
  const { data: appt } = await db.from("appointments").select("id, status, starts_at, offerings:offerings!appointments_offering_id_fkey(name)")
    .eq("id", appointmentId).eq("client_id", clientId).eq("contact_id", contactId).in("status", ["marcado", "confirmado"])
    .gt("starts_at", new Date().toISOString()).maybeSingle();
  if (!appt) return null;
  if (appt.status === "marcado") {
    const { error } = await db.rpc("change_appointment", { target: appt.id, new_status: "confirmado", p_client_id: clientId });
    if (error) return null;
  }
  const { data: client } = await db.from("clients").select("timezone").eq("id", clientId).maybeSingle();
  return { startsAt: appt.starts_at as string, service: (appt.offerings as unknown as { name: string } | null)?.name ?? null, timezone: (client?.timezone as string | null) ?? null };
}

// Conversa com atendente humano: a Naya não responde nem reativa a IA. Aqui só se registra, sem mensagem alguma, a confirmação que o
// cliente deu à pergunta do agendador (a última mensagem enviada na conversa tem de ser essa pergunta e a resposta tem de ser curta e clara).
export async function confirmWhileHuman(db: Db, i: { clientId: string; conversationId: string; contactId: string; text: string }): Promise<boolean> {
  if (!isPlainConfirm(i.text)) return false;
  const { data: last } = await db.from("messages").select("payload").eq("client_id", i.clientId).eq("conversation_id", i.conversationId).eq("direction", "out")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  const ask: ConfirmacaoAsk | null = readConfirmacaoAsk(last?.payload);
  return !!ask && (await confirmAppointment(db, i.clientId, i.contactId, ask.appointmentId)) !== null;
}
