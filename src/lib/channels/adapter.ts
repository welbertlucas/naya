// Interface única dos canais: todo canal vira este formato ao chegar e sai deste formato ao enviar.
// O núcleo (src/lib/core.ts) só conhece isto; nunca importa código de um canal específico.

export type Inbound = {
  externalId: string; // id da mensagem no canal (evita gravar a mesma duas vezes)
  from: { id: string; name: string | null; phone?: string | null }; // phone: telefone padronizado, quando o canal informa (WhatsApp)
  chatId: string; // para onde responder
  kind: "texto" | "audio" | "imagem" | "arquivo";
  text: string;
  media?: { fileId: string; mime: string; seconds?: number; ref?: unknown }; // áudio ou arquivo: baixado pelo adaptador. ref: referência opaca que só o adaptador do canal entende (o núcleo nunca a lê, grava nem registra)
};
// humanAgent: SÓ quem define é deliverToChannel (src/lib/core.ts), no servidor, para a resposta escrita por um atendente no painel fora da janela padrão do canal.
// Qualquer valor vindo de quem chama é descartado lá. Nunca para IA, automação, campanha ou mensagem promocional.
export type Outbound = { text: string; imageUrl?: string | null; audio?: { data: Uint8Array; mime: string; filename: string } | null; humanAgent?: boolean };
// Por que o envio falhou, quando o canal sabe dizer (sem "reason" = erro definitivo):
//   window = fora da janela de resposta do canal (WhatsApp oficial, 24h); transient = erro temporário e comprovadamente NÃO entregue (5xx/429);
//   uncertain = tempo esgotado ou sem resposta: a mensagem pode ter saído, então nunca é reenviada sozinha.
export type SendFailure = "window" | "transient" | "uncertain";
export type SendResult = { ok: true; externalId: string | null } | { ok: false; error: string; reason?: SendFailure };

// Acesso ao canal: o token (criptografado no banco) e a conta no canal (channels.external_id; no WhatsApp, o Phone Number ID).
export type ChannelAuth = { token: string; account: string | null };

// Indicador de presença na conversa, antes da resposta. Só o que o canal realmente mostra: o canal diz em "modes" (composing = digitando; recording = gravando áudio).
// Melhor esforço: nunca lança e nunca atrasa a resposta. start devolve false se o canal recusou (quem chamou para de insistir).
export type PresenceMode = "composing" | "recording";
export type ChannelPresence = {
  modes: PresenceMode[];
  renewMs?: number; // o estado some sozinho depois disso e a chamada só retorna então: repetir enquanto a resposta é preparada. Sem renewMs, uma chamada basta.
  start(auth: ChannelAuth, chatId: string, mode: PresenceMode, o: { messageId: string; durationMs: number }): Promise<boolean>;
  stop?(auth: ChannelAuth, chatId: string): Promise<void>; // apaga o indicador antes de ele expirar, quando o canal sabe fazer isso
};

export type ChannelAdapter = {
  kind: string;
  capabilities: { maxText: number; buttons: boolean; audio: boolean };
  parse(body: unknown): Inbound | null;
  send(auth: ChannelAuth, chatId: string, msg: Outbound): Promise<SendResult>;
  typing(auth: ChannelAuth, chatId: string): Promise<void>;
  presence?: ChannelPresence; // digitando / gravando áudio (WhatsApp); ligado por canal em channels.settings.presence (src/lib/presence.ts)
  download?(auth: ChannelAuth, fileId: string, media?: Inbound["media"]): Promise<{ data: Uint8Array; mime: string } | null>;
  profilePhoto?(auth: ChannelAuth, userId: string): Promise<{ data: Uint8Array; mime: string } | null>; // foto de perfil do cliente, quando o canal entrega
  replyWindow?: { standardMs: number; humanMs: number }; // canal com janela de resposta (Instagram: 24 h, e até 7 dias só para atendente humano); sem ele, o canal não tem janela própria aqui
  inboundIdPrefix?: string; // prefixo do id externo que o WEBHOOK do canal grava nas mensagens recebidas; sem ele, o canal não pode usar a exceção transacional do modo teste (F12)
};

// Parte um texto longo em pedaços que o canal aceita, quebrando de preferência em parágrafo, linha ou espaço.
export function splitText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const slice = rest.slice(0, max);
    const cut = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("\n"), slice.lastIndexOf(" "));
    const at = cut > max * 0.5 ? cut : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}
