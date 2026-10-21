import "server-only";
import { type ConfirmacaoAsk, isPlainConfirm, numberedChoice, readConfirmacaoAsk } from "@/lib/confirmacao-chat-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { moduleAllowed } from "@/lib/module-access-data";

type Db = ReturnType<typeof createAdminClient>;

export type ConfirmedAppointment = { startsAt: string; service: string | null; timezone: string | null };

// Única regra para confirmar presença pela conversa (com a IA ou com atendente humano): o agendamento é da empresa e do contato da conversa,
// está marcado/confirmado e não começou. A troca para "confirmado" é UMA atualização condicional (status ainda "marcado"): duas mensagens
// ao mesmo tempo só mudam uma vez e um cancelamento, comparecimento ou falta que chegue antes nunca é desfeito. Repetir "confirmo" não muda nada.
const SELECT = "id, starts_at, offerings:offerings!appointments_offering_id_fkey(name)";
export async function confirmAppointment(db: Db, clientId: string, contactId: string, appointmentId: string): Promise<ConfirmedAppointment | null> {
  const now = new Date().toISOString();
  const { data: changed } = await db.from("appointments").update({ status: "confirmado" })
    .eq("id", appointmentId).eq("client_id", clientId).eq("contact_id", contactId).eq("status", "marcado").gt("starts_at", now).select(SELECT).maybeSingle();
  let appt = changed;
  if (!appt) { // já confirmado (outra mensagem ou o atendente chegou primeiro) conta como confirmado; qualquer outro estado, não
    const { data: already } = await db.from("appointments").select(SELECT)
      .eq("id", appointmentId).eq("client_id", clientId).eq("contact_id", contactId).eq("status", "confirmado").gt("starts_at", now).maybeSingle();
    appt = already;
  }
  if (!appt) return null;
  const { data: client } = await db.from("clients").select("timezone").eq("id", clientId).maybeSingle();
  return { startsAt: appt.starts_at as string, service: (appt.offerings as unknown as { name: string } | null)?.name ?? null, timezone: (client?.timezone as string | null) ?? null };
}

// Conversa com atendente humano: a Naya não responde nem reativa a IA. Aqui só se registra, sem mensagem alguma, a confirmação que o
// cliente deu à pergunta do agendador (a última mensagem enviada na conversa tem de ser essa pergunta e a resposta tem de ser curta e clara).
export async function confirmWhileHuman(db: Db, i: { clientId: string; conversationId: string; contactId: string; text: string }): Promise<boolean> {
  const digit = numberedChoice(i.text) === 1; // "1" só vale se a pergunta enviada mostrava as opções numeradas (conferido abaixo); 2 e 3 ficam com o atendente
  if (!isPlainConfirm(i.text) && !digit) return false;
  const { data: last } = await db.from("messages").select("payload, delivery_status").eq("client_id", i.clientId).eq("conversation_id", i.conversationId).eq("direction", "out")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  const ask: ConfirmacaoAsk | null = last?.delivery_status === "falhou" ? null : readConfirmacaoAsk(last?.payload); // pergunta que não chegou ao cliente não vale como pergunta
  if (!ask || (digit && !ask.numbered)) return false;
  if (!(await moduleAllowed(i.clientId, "agenda", "chat:confirmacao-humano"))) return false; // Agenda desligada (módulo): nada é confirmado
  return (await confirmAppointment(db, i.clientId, i.contactId, ask.appointmentId)) !== null;
}
