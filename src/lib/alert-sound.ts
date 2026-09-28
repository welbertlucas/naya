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
