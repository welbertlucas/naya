import type { ChannelAdapter, ChannelAuth, PresenceMode } from "@/lib/channels/adapter";

// Indicador de "digitando" / "gravando áudio" no WhatsApp enquanto a Naya prepara a resposta. Ligado por canal em channels.settings.presence === "typing"
// (mesmo padrão do ai_reply: sem migração, desligado por padrão; qualquer outro valor mantém o comportamento de sempre, sem indicador).
// É só um sinal visual: não envia mensagem, não depende do modo teste (que protege envios proativos) e só começa depois de o núcleo decidir que vai responder
// (nunca com a conversa em atendimento humano, descadastro, limite por minuto ou mensagem que não é texto/áudio).
export const PRESENCE_STEP_MS = 8000; // cada pedido ao canal que renova (Evolution) mostra o estado por este tempo
export const PRESENCE_MAX_MS = 45_000; // teto: um indicador nunca fica ativo indefinidamente, mesmo que a resposta demore ou o processo trave

export const presenceEnabled = (settings: unknown) =>
  !!settings && typeof settings === "object" && !Array.isArray(settings) && (settings as Record<string, unknown>).presence === "typing";

// "Gravando" só quando a resposta será mesmo uma mensagem de voz E o canal sabe mostrar isso; sem o recurso (API oficial da Meta), não se imita com "digitando".
export function pickPresence(adapter: ChannelAdapter, replyIsVoice: boolean): PresenceMode | null {
  const modes = adapter.presence?.modes ?? [];
  const mode: PresenceMode = replyIsVoice ? "recording" : "composing";
  return modes.includes(mode) ? mode : null;
}

export type PresenceHandle = { stop(replied: boolean): void };

// Começa sem esperar (o núcleo segue direto para a resposta). Falha do canal nunca sobe. stop(replied): para de renovar; se a resposta não saiu, apaga o indicador na hora
// (quando o canal sabe); se saiu, o próprio WhatsApp já o apagou.
export function startPresence(i: { adapter: ChannelAdapter; auth: ChannelAuth; chatId: string; messageId: string; settings: unknown; replyIsVoice: boolean }): PresenceHandle | null {
  const p = i.adapter.presence;
  const mode = presenceEnabled(i.settings) ? pickPresence(i.adapter, i.replyIsVoice) : null;
  if (!p || !mode) return null;
  let active = true;
  const t0 = Date.now();
  void (async () => {
    try {
      do {
        if (!(await p.start(i.auth, i.chatId, mode, { messageId: i.messageId, durationMs: PRESENCE_STEP_MS }))) break; // recusado: não insiste
      } while (active && p.renewMs && Date.now() - t0 < PRESENCE_MAX_MS);
    } catch { /* indicador é melhor esforço */ }
  })();
  return {
    stop(replied) {
      if (!active) return;
      active = false;
      if (!replied) void Promise.resolve(p.stop?.(i.auth, i.chatId)).catch(() => undefined);
    },
  };
}
