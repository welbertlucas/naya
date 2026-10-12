import type { ChannelAdapter, ChannelAuth, PresenceMode } from "@/lib/channels/adapter";

// Indicador de "digitando" / "gravando áudio" no WhatsApp enquanto a Naya prepara a resposta. Ligado por canal em channels.settings.presence === "typing"
// (mesmo padrão do ai_reply: sem migração, desligado por padrão; qualquer outro valor mantém o comportamento de sempre, sem indicador).
// É só um sinal visual: não envia mensagem, não depende do modo teste (que protege envios proativos) e só começa depois de o núcleo decidir que vai responder
// (nunca com a conversa em atendimento humano, descadastro, limite por minuto ou mensagem que não é texto/áudio).
export const PRESENCE_STEP_MS = 8000; // cada pedido ao canal que renova (Evolution) mostra o estado por este tempo
export const PRESENCE_MAX_MS = 45_000; // teto: um indicador nunca fica ativo indefinidamente, mesmo que a resposta demore ou o processo trave

export const presenceEnabled = (settings: unknown) =>
  !!settings && typeof settings === "object" && !Array.isArray(settings) && (settings as Record<string, unknown>).presence === "typing";

// Gravação da opção (tela Configurações → Canais): MESCLA em channels.settings. Liga = presence "typing"; desliga = remove só a chave. Todas as outras chaves
// (ai_reply, f44_*, waba_id...) passam intactas; nunca se devolve um objeto só com presence. Entrada que não é objeto vira {} (nada a preservar).
export function mergePresence(settings: unknown, on: boolean): Record<string, unknown> {
  const base = settings && typeof settings === "object" && !Array.isArray(settings) ? { ...(settings as Record<string, unknown>) } : {};
  if (on) base.presence = "typing";
  else delete base.presence;
  return base;
}

// "Gravando" só quando a resposta será mesmo uma mensagem de voz E o canal sabe mostrar isso; sem o recurso (API oficial da Meta), não se imita com "digitando".
export function pickPresence(adapter: ChannelAdapter, replyIsVoice: boolean): PresenceMode | null {
  const modes = adapter.presence?.modes ?? [];
  const mode: PresenceMode = replyIsVoice ? "recording" : "composing";
  return modes.includes(mode) ? mode : null;
}

export type PresenceHandle = { stop(replied: boolean): void };

// Registro técnico mínimo: canal (tipo do adaptador), modo e o que aconteceu. Nunca telefone, id de mensagem, texto, credencial nem a mensagem do erro (que pode trazer URL).
const warn = (adapter: ChannelAdapter, mode: PresenceMode, what: string) => console.warn("presença:", what, { canal: adapter.kind, modo: mode });

// Começa sem esperar (o núcleo segue direto para a resposta). Falha do canal nunca sobe. stop(replied): para de renovar; se a resposta não saiu, apaga o indicador na hora
// (quando o canal sabe); se saiu, o próprio WhatsApp já o apagou. O tempo total pedido ao canal nunca passa de PRESENCE_MAX_MS: o último passo é encurtado.
export function startPresence(i: { adapter: ChannelAdapter; auth: ChannelAuth; chatId: string; messageId: string; settings: unknown; replyIsVoice: boolean }): PresenceHandle | null {
  const p = i.adapter.presence;
  const mode = presenceEnabled(i.settings) ? pickPresence(i.adapter, i.replyIsVoice) : null;
  if (!p || !mode) return null;
  let active = true;
  const t0 = Date.now();
  void (async () => {
    try {
      for (;;) {
        const left = PRESENCE_MAX_MS - (Date.now() - t0);
        if (!active || left <= 0) break;
        if (!(await p.start(i.auth, i.chatId, mode, { messageId: i.messageId, durationMs: Math.min(PRESENCE_STEP_MS, left) }))) { warn(i.adapter, mode, "canal recusou o indicador"); break; } // recusado: não insiste
        if (!p.renewMs) break;
      }
    } catch (e) { warn(i.adapter, mode, `falha ao ativar o indicador (${e instanceof Error ? e.name : "erro"})`); } // melhor esforço
  })();
  return {
    stop(replied) {
      if (!active) return;
      active = false;
      if (replied) return;
      try { // uma exceção síncrona do adaptador não pode escapar (o stop roda no finally de handleInbound)
        void Promise.resolve(p.stop?.(i.auth, i.chatId)).catch(() => warn(i.adapter, mode, "falha ao apagar o indicador"));
      } catch { warn(i.adapter, mode, "falha ao apagar o indicador"); }
    },
  };
}
