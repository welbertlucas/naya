import { createHash, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { whatsappGateway } from "@/lib/channels/whatsapp-gateway";
import { channelAuth, handleInbound } from "@/lib/core";
import { handleConnectionSignal } from "@/lib/gateway/connection";
import { ingestGatewayEvent } from "@/lib/gateway/ingest";
import { aiReplyEnabled, ingestTeamMessage } from "@/lib/gateway/reply";
import { getGatewayDriver } from "@/lib/gateway/registry";
import { decrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

// Webhook do gateway do WhatsApp (Evolution API), F44. Um endereço só para todas as instâncias.
// Quem é a empresa: gateway_instance (pelo nome da instância que o gateway informa) -> canal -> client_id. Nada do payload decide a empresa.
// Segredo: cabeçalho x-naya-gateway-secret, comparado em tempo constante com o segredo do canal (secrets, 'webhook_secret', cifrado). Nunca na URL.
// Responde na hora; a gravação (e, em áudio, a transcrição pelo Azure Speech) roda depois (after). Tratados: messages.upsert (grava) e connection.update (sinal: confirma o estado no gateway e sincroniza instância e canal); os outros eventos recebem 200 e são ignorados.
// Falha de autenticação, instância desconhecida e instância de outra empresa dão a MESMA resposta (401): não revela o que existe.
export const maxDuration = 60;

export const MAX_BODY = 256 * 1024;
export const MAX_PER_MINUTE = 30; // mensagens por instância por minuto
const INSTANCE = /^[A-Za-z0-9_-]{1,64}$/;

const digest = (v: string) => createHash("sha256").update(v).digest();
const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
const status = (code: number) => new Response(null, { status: code });

export async function POST(request: Request) {
  const given = request.headers.get("x-naya-gateway-secret") ?? "";
  if (!given) return status(401);

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return status(413);
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > MAX_BODY) return status(413);
  let body: Record<string, unknown>;
  try {
    const j = JSON.parse(new TextDecoder().decode(raw));
    if (!j || typeof j !== "object" || Array.isArray(j)) return status(400);
    body = j as Record<string, unknown>;
  } catch { return status(400); }

  // Um endereço por driver: este é o da Evolution. O parser é puro (sem rede nem banco); nada dele é usado antes da conferência do segredo.
  const driver = getGatewayDriver("evolution");
  const webhook = driver.parseWebhook(body);
  const instance = webhook.instance && INSTANCE.test(webhook.instance) ? webhook.instance : null;
  if (!instance) return status(401);

  const db = createAdminClient();
  const { data: gi } = await db.from("gateway_instances").select("client_id, channel_id").eq("driver", driver.name).eq("instance_name", instance).maybeSingle();
  if (!gi) return status(401);
  const { data: channel } = await db.from("channels").select("id, client_id, kind, external_id, active, settings").eq("id", gi.channel_id).eq("client_id", gi.client_id).eq("kind", "whatsapp_gateway").maybeSingle();
  if (!channel || !channel.active) return status(401);
  const { data: secret } = await db.from("secrets").select("value_enc").eq("client_id", channel.client_id).eq("owner_kind", "channel").eq("owner_id", channel.id).eq("name", "webhook_secret").maybeSingle();
  let expected: string | null = null;
  try { expected = decrypt(secret?.value_enc); } catch { /* ilegível: tratado como ausente */ }
  if (!expected || !sameSecret(given, expected)) return status(401);

  // connection.update: só sinal. Depois da autenticação acima; a confirmação no gateway e a gravação rodam depois da resposta.
  if (webhook.event === "connection" && webhook.connection) {
    const signal = webhook.connection.state, ref = { clientId: channel.client_id, channelId: channel.id };
    after(async () => {
      try {
        await handleConnectionSignal(db, driver, ref, instance, signal);
      } catch (e) {
        console.error("gateway: falha ao sincronizar conexão", channel.id, e instanceof Error ? e.message : "erro"); // só o id do canal
      }
    });
    return Response.json({ ok: true });
  }
  if (webhook.event !== "message") return Response.json({ ok: true, ignored: true });

  // Volume por instância (30/min): NÃO bloqueia. A Evolution pode não reenviar o evento, então descartar seria perder mensagem em silêncio.
  // Só mede (o que já foi gravado no último minuto) e registra o aviso, sem texto nem telefone, como base para a observabilidade futura.
  const { count } = await db.from("messages").select("id", { count: "exact", head: true }).eq("client_id", channel.client_id).eq("channel_id", channel.id)
    .like("external_id", `${driver.idPrefix}%`).gte("created_at", new Date(Date.now() - 60_000).toISOString());
  if ((count ?? 0) >= MAX_PER_MINUTE) console.warn("gateway: volume acima de 30 por minuto", channel.id, count);

  const parsed = webhook.message;
  if (!parsed) return Response.json({ ok: true, ignored: true }); // grupo, status, reação, apagada, sem conteúdo útil...
  // T8: com settings.ai_reply ligado, a mensagem do CLIENTE vai ao núcleo (que grava e responde; nunca gravar antes, senão vira "repetida" e não responde)
  // e o fromMe passa pela espera do eco. Desligado: só grava, como antes. O client_id é o da linha do canal.
  const ai = aiReplyEnabled(channel.settings);
  after(async () => {
    try {
      if (ai && !parsed.fromMe) {
        const auth = await channelAuth(channel);
        if (!auth) { console.error("gateway: canal sem credencial", channel.id); return; } // só o id do canal
        await handleInbound(channel, whatsappGateway, auth, parsed.msg);
      } else if (ai) await ingestTeamMessage(channel, parsed);
      else await ingestGatewayEvent(channel, parsed);
    } catch (e) {
      console.error("gateway: falha ao gravar mensagem", channel.id, e instanceof Error ? e.message : "erro"); // só o id do canal: sem texto, telefone nem segredo
    }
  });
  return Response.json({ ok: true });
}
