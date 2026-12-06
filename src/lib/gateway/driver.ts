// Contrato do driver do gateway do WhatsApp (F44, T5). O núcleo, as rotas e o adaptador só conhecem isto; as rotas, o formato de resposta
// e o formato do webhook do gateway (hoje só a Evolution API) ficam dentro da implementação do driver.
// O QR é segredo: vive só na memória da requisição. Erros trazem só um motivo curto ou o código HTTP (nunca URL, chave, token, corpo nem QR).
import type { Inbound, SendFailure } from "@/lib/channels/adapter";

export type GatewayAccess = { baseUrl: string; instance: string; token: string }; // token da INSTÂNCIA
export type GatewayAdmin = GatewayAccess & { adminKey: string }; // adminKey: só em script/servidor, só para criar a instância
export type ConnectionState = "conectado" | "conectando" | "desconectado" | "desconhecido"; // desconhecido: o gateway mandou um estado que não conhecemos (ou nenhum)
// reason (só nos envios): mesma classificação do canal da Meta (adapter.ts, SendFailure). Sem reason = falha definitiva.
export type DriverResult<T> = { ok: true; data: T } | { ok: false; error: string; reason?: SendFailure };
export type Fetch = typeof fetch;
// Resultado de connect, igual para qualquer gateway: já conectado, ou aguardando a leitura do QR. count (quando o gateway informa) cresce a cada QR novo:
// quem consulta compara com o último para saber se o QR mudou. O QR (data URL png) vive só na memória da requisição.
export type QrResult = { status: "connected" } | { status: "waiting_qr"; qr: string; count?: number };
// Código de pareamento (conectar com número de telefone, sem QR): 8 letras/números que a pessoa digita no WhatsApp do número. É uma senha de login como o QR:
// vive só na memória da requisição. Ele MUDA sempre que o gateway renova o pareamento, então quem mostra deve pedir o atual de tempos em tempos.
export type PairingResult = { status: "connected" } | { status: "waiting_code"; code: string };

// fromMe: a conta do WhatsApp enviou (equipe pelo celular); sentAt: horário da mensagem no WhatsApp (ISO), quando informado.
export type GatewayMessage = { instance: string; msg: Inbound; fromMe: boolean; fromPhone?: boolean; sentAt: string | null };
// fromPhone (só em fromMe): a mensagem da própria conta saiu de um aparelho da equipe (celular ou app de computador), não do gateway nem do WhatsApp Web.
// instance: nome da instância que o gateway informa (não validado); event "message" = nova mensagem; message = null quando não há o que atender
// (grupo, status, reação, apagada, sem conteúdo útil...).
// event "connection" = mudança de conexão (connection.update): state é só um SINAL (quem confirma é connectionState); reason é o código de motivo do gateway (ex.: 401 = saiu do aparelho).
export type GatewayWebhook = { instance: string | null; event: "message" | "connection" | "other"; message: GatewayMessage | null; connection: { state: ConnectionState; reason: number | null } | null };

// Dados da sessão conectada. phone: só dígitos (com DDI) do número que o PRÓPRIO gateway informa; null se ainda não há (nunca derivado de outra coisa).
export type GatewayConnectionInfo = { phone: string | null };

// Webhook que o gateway chama na Naya. secret vai num cabeçalho (nunca na URL); events são nomes da Naya, o driver traduz para os do gateway.
export type GatewayWebhookConfig = { url: string; secret: string; events: ("message" | "connection")[] };

export type GatewayDriver = {
  name: "evolution";
  idPrefix: string; // prefixo do id externo das mensagens deste driver (fica gravado em messages.external_id)
  parseWebhook(body: unknown): GatewayWebhook; // puro: sem rede, sem banco
  sendText(a: GatewayAccess, chatId: string, text: string, f?: Fetch): Promise<DriverResult<{ externalId: string | null }>>;
  sendVoice(a: GatewayAccess, chatId: string, audio: { data: Uint8Array; mime: string }, f?: Fetch): Promise<DriverResult<{ externalId: string | null }>>;
  // Presença na conversa: a Evolution mostra o estado por durationMs e volta a "pausado" sozinha; a chamada só retorna depois desse tempo ("paused" retorna na hora).
  sendPresence(a: GatewayAccess, chatId: string, presence: "composing" | "recording" | "paused", durationMs: number, f?: Fetch): Promise<DriverResult<Record<string, never>>>;
  downloadMedia(a: GatewayAccess, fileId: string, media?: Inbound["media"], f?: Fetch): Promise<{ data: Uint8Array; mime: string } | null>;
  connect(a: GatewayAccess, f?: Fetch): Promise<DriverResult<QrResult>>;
  // phone (só dígitos, com DDI) começa um pareamento por código; phone null só lê o código atual de um pareamento em andamento (não começa nada).
  pairingCode(a: GatewayAccess, phone: string | null, f?: Fetch, wait?: (ms: number) => Promise<void>): Promise<DriverResult<PairingResult>>;
  connectionState(a: GatewayAccess, f?: Fetch): Promise<DriverResult<{ state: ConnectionState }>>;
  // Só servidor. Idempotente: se a instância já existe E o token da instância confere, devolve created:false (reaproveita); nome em uso por outra instância é erro.
  createInstance(a: GatewayAdmin, f?: Fetch): Promise<DriverResult<{ instance: string; created: boolean }>>;
  // Desconecta a sessão do WhatsApp (logout no gateway) SEM apagar a instância nem as credenciais: dá para reconectar depois pelo QR (connect), com o mesmo nome.
  // Já desconectada: ok com alreadyDisconnected. O estado novo chega depois pelo connection.update (e por connectionState); quem grava é syncGatewayStatus.
  logout(a: GatewayAccess, f?: Fetch): Promise<DriverResult<{ alreadyDisconnected: boolean }>>;
  // Foto de perfil do contato (consulta, sem efeito na sessão). null = sem foto, perfil privado, falha ou arquivo fora do limite: a conversa nunca depende dela.
  profilePicture(a: GatewayAccess, chatId: string, f?: Fetch): Promise<{ data: Uint8Array; mime: string } | null>;
  // Número da sessão conectada, como o gateway informa (consulta, sem efeito na sessão).
  connectionInfo(a: GatewayAccess, f?: Fetch): Promise<DriverResult<GatewayConnectionInfo>>;
  // Configura (ou sobrescreve) o webhook da instância; repetir com os mesmos dados é seguro.
  setWebhook(a: GatewayAccess, w: GatewayWebhookConfig, f?: Fetch): Promise<DriverResult<{ configured: true }>>;
};

// Credencial do canal (tabela secrets, name "bot_token", cifrada): JSON { baseUrl, instance, token }; o token é o da INSTÂNCIA.
export function parseGatewayCreds(raw: string | null | undefined): GatewayAccess | null {
  try {
    const j = JSON.parse(raw ?? "") as Partial<GatewayAccess>;
    if (typeof j.baseUrl !== "string" || typeof j.instance !== "string" || typeof j.token !== "string") return null;
    if (!/^https?:\/\//.test(j.baseUrl) || !/^[A-Za-z0-9_-]{1,64}$/.test(j.instance) || j.token.length < 16) return null;
    return { baseUrl: j.baseUrl.replace(/\/+$/, ""), instance: j.instance, token: j.token };
  } catch {
    return null;
  }
}
