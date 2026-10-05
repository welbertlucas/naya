// F44 (ensaio do WhatsApp pelo gateway): regras de proteção, puras e sem importar o núcleo.
// O ensaio só existe fora de produção e só para a empresa de teste (F44_ENSAIO_CLIENT_ID). Em produção, tudo aqui devolve "desligado".
import type { SupabaseClient } from "@supabase/supabase-js";

export const MAX_WEBHOOK_BODY = 4_000_000; // abaixo do limite de 4,5 MB do corpo de uma função da Vercel
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type EnsaioConfig = { clientId: string; secret: string };
type Env = Record<string, string | undefined>;

// Liga só com F44_ENSAIO=1, empresa de teste (uuid), segredo do webhook (24+ caracteres) e execução LOCAL: VERCEL_ENV ausente
// (next dev/start no computador) ou "development" (vercel dev). "production" e "preview" (e qualquer outro valor) ficam de fora.
export function ensaioConfig(env: Env = process.env): EnsaioConfig | null {
  const vercelEnv = env.VERCEL_ENV ?? "";
  if (env.F44_ENSAIO !== "1" || (vercelEnv !== "" && vercelEnv !== "development")) return null;
  const clientId = (env.F44_ENSAIO_CLIENT_ID ?? "").trim().toLowerCase();
  const secret = (env.F44_ENSAIO_SECRET ?? "").trim();
  if (!UUID.test(clientId) || secret.length < 24) return null;
  return { clientId, secret };
}

export type EnsaioChannel = { kind: string; client_id?: string; settings?: unknown };
const settingsOf = (c: EnsaioChannel) => (c.settings && typeof c.settings === "object" ? (c.settings as Record<string, unknown>) : {});

// O canal é de ensaio: tipo certo, da empresa de teste e marcado em settings (f44_ensaio=true).
export const isEnsaioChannel = (c: EnsaioChannel, cfg: EnsaioConfig) =>
  c.kind === "whatsapp_gateway" && c.client_id === cfg.clientId && settingsOf(c).f44_ensaio === true;

// Nome da instância da Evolution que este canal aceita (o payload precisa trazer o mesmo nome).
export const ensaioInstance = (c: EnsaioChannel): string | null => {
  const v = settingsOf(c).f44_instance;
  return typeof v === "string" && v ? v : null;
};

// Exceção ESTREITA do modo teste (F16): no canal de ensaio, o envio proativo (equipe pelo painel etc.) vai ao próprio contato
// da conversa, e só se ele já escreveu naquele canal. Qualquer outro canal, empresa ou ambiente continua em modo teste.
export async function ensaioDirectDelivery(
  db: SupabaseClient, channel: { id: string } & EnsaioChannel & { client_id?: string }, clientId: string, conversationId: string, env: Env = process.env,
): Promise<boolean> {
  const cfg = ensaioConfig(env);
  if (!cfg || clientId !== cfg.clientId || !isEnsaioChannel({ ...channel, client_id: clientId }, cfg)) return false;
  const { count } = await db.from("messages").select("id", { count: "exact", head: true })
    .eq("client_id", clientId).eq("conversation_id", conversationId).eq("channel_id", channel.id).eq("direction", "in");
  return (count ?? 0) > 0;
}
