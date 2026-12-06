// Quem ouve o som de mensagem nova (sem depender do servidor, para poder testar).
export type SoundPref = "equipe" | "todas" | "desligado";
export type ConvForSound = { status: string; assignee: string | null; department_id: string | null };

export function shouldChime(pref: SoundPref, c: ConvForSound, me: string, myDept: string | null) {
  if (pref === "desligado") return false;
  if (pref === "todas") return true;
  if (c.status !== "humano") return false; // com a IA: a Naya está resolvendo
  if (c.assignee) return c.assignee === me;
  return !c.department_id || !myDept || c.department_id === myDept;
}

// F56 (decisão do dono, 06/12/2026): no lugar do e-mail urgente, o painel toca um alerta A CADA MINUTO enquanto houver cliente esperando a equipe,
// para todos com acesso a Conversas (mesmo quem desligou o som de mensagem nova). Esperando = a conversa passou para a equipe (status "humano")
// e ninguém da equipe escreveu nela desde a passagem. Para quando a equipe responde ou devolve a conversa para a Naya (status sai de "humano").
export const WAITING_ALERT_MS = 60000;
export type WaitingConv = { id: string; handoff_at: string | null; name: string | null };
export function waitingForTeam(convs: WaitingConv[], teamReplies: { conversation_id: string; created_at: string }[]): WaitingConv[] {
  const lastReply = new Map<string, string>();
  for (const r of teamReplies) if ((lastReply.get(r.conversation_id) ?? "") < r.created_at) lastReply.set(r.conversation_id, r.created_at);
  return convs.filter((c) => {
    const replied = lastReply.get(c.id);
    if (!replied) return true;
    return !!c.handoff_at && Date.parse(replied) < Date.parse(c.handoff_at); // respondeu antes de passar de novo para a equipe
  });
}
