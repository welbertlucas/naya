// Interface única dos canais: todo canal vira este formato ao chegar e sai deste formato ao enviar.
// O núcleo (src/lib/core.ts) só conhece isto; nunca importa código de um canal específico.

export type Inbound = {
  externalId: string; // id da mensagem no canal (evita gravar a mesma duas vezes)
  from: { id: string; name: string | null };
  chatId: string; // para onde responder
  kind: "texto" | "audio" | "imagem" | "arquivo";
  text: string;
  media?: { fileId: string; mime: string; seconds?: number }; // áudio ou arquivo: baixado pelo adaptador
};
export type Outbound = { text: string; imageUrl?: string | null; audio?: { data: Uint8Array; mime: string; filename: string } | null };
export type SendResult = { ok: true; externalId: string | null } | { ok: false; error: string };

export type ChannelAdapter = {
  kind: string;
  capabilities: { maxText: number; buttons: boolean; audio: boolean };
  parse(body: unknown): Inbound | null;
  send(token: string, chatId: string, msg: Outbound): Promise<SendResult>;
  typing(token: string, chatId: string): Promise<void>;
  download?(token: string, fileId: string): Promise<{ data: Uint8Array; mime: string } | null>;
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
