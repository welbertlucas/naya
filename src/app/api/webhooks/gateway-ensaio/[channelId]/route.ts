import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { parseEvolutionMessage } from "@/lib/channels/evolution-gateway";
import { whatsappGateway } from "@/lib/channels/whatsapp-gateway";
import { channelAuth, handleInbound } from "@/lib/core";
import { ensaioConfig, ensaioInstance, isEnsaioChannel, MAX_WEBHOOK_BODY } from "@/lib/f44-ensaio";
import { createAdminClient } from "@/lib/supabase/admin";

// Webhook de ENSAIO do WhatsApp pelo gateway (Evolution API). Só existe com F44_ENSAIO=1, fora de produção, e só para a empresa
// de teste (F44_ENSAIO_CLIENT_ID); em qualquer outro caso responde 404 como se a rota não existisse.
// Mesmo molde do Telegram: o endereço identifica o canal, o segredo vem no cabeçalho, responde na hora e processa depois.
// O client_id vem SÓ da linha de "channels" encontrada pelo channelId, nunca do payload, do cabeçalho ou do corpo.
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(request: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const cfg = ensaioConfig();
  if (!cfg) return new Response(null, { status: 404 });
  const { channelId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(channelId)) return new Response(null, { status: 404 });
  if (!same(request.headers.get("x-naya-test") ?? "", cfg.secret)) return new Response(null, { status: 401 });

  if (Number(request.headers.get("content-length") ?? 0) > MAX_WEBHOOK_BODY) return new Response(null, { status: 413 });
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > MAX_WEBHOOK_BODY) return new Response(null, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response(null, { status: 400 }); }

  const { data: channel } = await createAdminClient().from("channels").select("id, client_id, kind, status, active, external_id, settings")
    .eq("id", channelId).eq("client_id", cfg.clientId).eq("kind", "whatsapp_gateway").maybeSingle();
  if (!channel || !channel.active || channel.status !== "conectado" || !isEnsaioChannel(channel, cfg)) return new Response(null, { status: 404 });

  const parsed = parseEvolutionMessage(body);
  if (!parsed) return Response.json({ ok: true }); // conexão, grupo, status, eco do que a conta enviou, reação...
  if (parsed.instance !== ensaioInstance(channel)) return Response.json({ ok: true }); // instância de outro canal: descarta
  after(async () => {
    const auth = await channelAuth(channel);
    if (!auth) { console.error("gateway-ensaio: canal sem credencial", channel.id); return; } // só o id do canal: sem token, endereço, texto ou telefone
    try {
      await handleInbound(channel, whatsappGateway, auth, parsed.msg);
    } catch (e) {
      console.error("gateway-ensaio: falha ao processar", channel.id, e instanceof Error ? e.message : e);
    }
  });
  return Response.json({ ok: true });
}
