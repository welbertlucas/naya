// Janela de resposta de canais que limitam o tempo para responder (Instagram: 24 h padrão; até 7 dias só por atendente humano, com a tag oficial).
// Regra pura, sem servidor, para poder testar os limites. Tudo em instantes absolutos (ms desde 1970): fuso horário não entra na conta, só na exibição.
// Limites EXCLUSIVOS: com exatamente 24 h (ou 7 dias) a janela já está encerrada. Na dúvida, bloquear, nunca arriscar o envio.
export type ReplyWindowLimits = { standardMs: number; humanMs: number };
export const HOUR_MS = 3600 * 1000;
export const INSTAGRAM_WINDOW: ReplyWindowLimits = { standardMs: 24 * HOUR_MS, humanMs: 7 * 24 * HOUR_MS };

// CHAVE: a Meta só entrega a resposta de atendente entre 24 h e 7 dias (recurso Human Agent) depois de aprovar o app no App Review.
// Enquanto estiver false, a tela AVISA que a mensagem pode não ser entregue (o envio NÃO é bloqueado: a Meta é quem decide). Quando a Meta aprovar, troque para true.
export const INSTAGRAM_HUMAN_AGENT_APPROVED = false;

// padrao = dentro das 24 h (IA, automação e atendente); humano = entre 24 h e 7 dias (SÓ atendente, com a tag); fechada = sem como responder.
export type ReplyWindowState = {
  state: "padrao" | "humano" | "fechada";
  standardEndsAt: string | null; // ISO (UTC) do fim da janela padrão; null se o cliente nunca escreveu
  humanEndsAt: string | null;
};

export function replyWindowState(lastInboundAt: string | null | undefined, limits: ReplyWindowLimits, now: number = Date.now()): ReplyWindowState {
  const t = lastInboundAt ? Date.parse(lastInboundAt) : NaN;
  if (!Number.isFinite(t)) return { state: "fechada", standardEndsAt: null, humanEndsAt: null };
  const age = now - t;
  const iso = (ms: number) => new Date(t + ms).toISOString();
  const ends = { standardEndsAt: iso(limits.standardMs), humanEndsAt: iso(limits.humanMs) };
  if (age < 0) return { state: "padrao", ...ends }; // relógio adiantado: a mensagem é do futuro, vale como recém-chegada
  return { state: age < limits.standardMs ? "padrao" : age < limits.humanMs ? "humano" : "fechada", ...ends };
}

// O que o envio pode fazer neste estado. human = a mensagem foi escrita por um atendente no painel (decidido no servidor).
export type WindowDecision = { ok: true; humanAgent: boolean } | { ok: false; error: string };
export function decideWindowSend(w: ReplyWindowState, human: boolean): WindowDecision {
  if (w.state === "padrao") return { ok: true, humanAgent: false };
  if (w.state === "humano") {
    return human
      ? { ok: true, humanAgent: true }
      : { ok: false, error: "Fora da janela de 24 horas do Instagram: só um atendente consegue responder agora, pelo painel (até 7 dias depois da última mensagem do cliente)." };
  }
  return { ok: false, error: w.humanEndsAt
    ? "Passaram mais de 7 dias desde a última mensagem do cliente: o Instagram não permite responder. O cliente precisa enviar uma nova mensagem."
    : "O cliente ainda não enviou mensagem por este canal: o Instagram só permite responder depois que ele escreve." };
}

// Texto do aviso na tela da conversa (null = nada a avisar). `fmt` formata o instante para o atendente (fuso de Brasília na tela).
export function windowNotice(w: ReplyWindowState, fmt: (iso: string) => string, humanAgentApproved: boolean = INSTAGRAM_HUMAN_AGENT_APPROVED): { tone: "info" | "warn" | "block"; text: string } | null {
  if (w.state === "padrao") return w.standardEndsAt ? { tone: "info", text: `Janela de resposta do Instagram aberta até ${fmt(w.standardEndsAt)}.` } : null;
  if (w.state === "humano" && !humanAgentApproved) {
    return { tone: "warn", text: "Passaram 24 horas da última mensagem do cliente. O Instagram ainda não liberou para a Naya a resposta de atendente depois desse prazo, então a mensagem pode não ser entregue. A Naya e as automações não enviam mais. Se precisar falar com este cliente, combine por outro canal ou espere ele escrever de novo." };
  }
  if (w.state === "humano") return { tone: "warn", text: `Passaram 24 horas da última mensagem do cliente. Você ainda pode responder como atendente até ${fmt(w.humanEndsAt!)}; a Naya e as automações não enviam mais. Só atendimento: nada de promoções ou ofertas.` };
  const d = decideWindowSend(w, true);
  return { tone: "block", text: d.ok ? "" : d.error };
}
