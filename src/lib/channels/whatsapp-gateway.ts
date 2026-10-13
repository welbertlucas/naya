// Adaptador do WhatsApp pela conexão NÃO oficial (gateway, uma instância por empresa, pareada por QR). Adaptador fino: toda a conversa com o
// gateway (rotas, formato do webhook, mídia) fica no driver (src/lib/gateway). Hoje o único driver é a Evolution API.
// Sem janela de 24h e sem modelos aprovados. O canal oficial da Meta continua em whatsapp.ts e não muda.
// A credencial do canal (tabela secrets, name "bot_token", cifrada) é um JSON { baseUrl, instance, token }; o token é o da
// INSTÂNCIA (a chave de administração do gateway nunca passa por aqui).
import { type ChannelAdapter, type ChannelAuth, splitText } from "@/lib/channels/adapter";
import { type GatewayAccess, parseGatewayCreds } from "@/lib/gateway/driver";
import { getGatewayDriver } from "@/lib/gateway/registry";

export { parseGatewayCreds };
export type GatewayCreds = GatewayAccess;

const driver = getGatewayDriver("evolution");

export const whatsappGateway: ChannelAdapter = {
  kind: "whatsapp_gateway",
  capabilities: { maxText: 4096, buttons: false, audio: true },
  inboundIdPrefix: driver.idPrefix,
  parse: (body) => {
    const m = driver.parseWebhook(body).message;
    return m && !m.fromMe ? m.msg : null; // eco do próprio número nunca vira mensagem de cliente
  },
  async send(auth: ChannelAuth, chatId, msg) {
    const creds = parseGatewayCreds(auth.token);
    if (!creds) return { ok: false, error: "Canal do WhatsApp sem credencial válida" };
    // Imagem de saída ainda não: vai como link no fim do texto. Áudio: se a mensagem de voz sair, só ela sai; o texto é apenas o plano B se o áudio falhar.
    const text = [msg.text, msg.imageUrl].filter(Boolean).join("\n\n");
    let first: string | null = null;
    if (msg.audio) {
      const a = await driver.sendVoice(creds, chatId, msg.audio);
      if (a.ok) return { ok: true, externalId: a.data.externalId }; // áudio entregue: não repete a resposta em texto
      if (!text) return { ok: false, error: a.error, ...(a.reason ? { reason: a.reason } : {}) }; // sem texto para cair de volta: falha de verdade
      // com texto: o áudio falhou, mas o texto abaixo vai no lugar (a resposta conta como entregue se ele sair)
    }
    let delivered = false;
    for (const part of text ? splitText(text, 4096) : []) {
      const r = await driver.sendText(creds, chatId, part);
      // Parte anterior já saiu: o cliente pode ter recebido parte da resposta, então a falha vira "incerta" (a equipe confere; nada é reenviado sozinho).
      if (!r.ok) return { ok: false, error: r.error, ...(delivered ? { reason: "uncertain" as const } : r.reason ? { reason: r.reason } : {}) };
      delivered = true;
      if (first === null && r.data.externalId) first = r.data.externalId;
    }
    return { ok: true, externalId: first };
  },
  // Foto de perfil do contato (consulta ao gateway; contact-photo.ts guarda e só repete depois de 7 dias).
  async profilePhoto(auth, chatId) {
    const creds = parseGatewayCreds(auth.token);
    return creds ? driver.profilePicture(creds, chatId) : null;
  },
  async typing() {}, // sem efeito: a presença (digitando / gravando) é o bloco "presence" abaixo, ligado por canal
  // O gateway aceita presença por conversa (com o número do contato): digitando e gravando. A chamada dura o tempo pedido e depois volta a "pausado" (rota no driver).
  presence: {
    modes: ["composing", "recording"],
    renewMs: 8000,
    async start(auth, chatId, mode, o) {
      const creds = parseGatewayCreds(auth.token);
      return !!creds && (await driver.sendPresence(creds, chatId, mode, o.durationMs)).ok;
    },
    async stop(auth, chatId) {
      const creds = parseGatewayCreds(auth.token);
      if (creds) await driver.sendPresence(creds, chatId, "paused", 0);
    },
  },
  async download(auth, fileId, media) {
    const creds = parseGatewayCreds(auth.token);
    return creds ? driver.downloadMedia(creds, fileId, media) : null;
  },
};
