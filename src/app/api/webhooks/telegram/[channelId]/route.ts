import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { telegram } from "@/lib/channels/telegram";
import { channelAuth, handleInbound } from "@/lib/core";
import { decrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

// Webhook do Telegram: o endereço identifica o canal e o Telegram manda a senha secreta no cabeçalho.
// Confere a senha, responde na hora (o Telegram não espera) e processa depois; repetidas são ignoradas pelo id.
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(request: Request, ctx: RouteContext<"/api/webhooks/telegram/[channelId]">) {
  const { channelId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(channelId)) return new Response(null, { status: 404 });
  const db = createAdminClient();
  const [{ data: channel }, { data: secret }] = await Promise.all([
    db.from("channels").select("id, client_id, kind, status, active, external_id").eq("id", channelId).eq("kind", "telegram").maybeSingle(),
    db.from("secrets").select("value_enc").eq("owner_kind", "channel").eq("owner_id", channelId).eq("name", "webhook_secret").maybeSingle(),
  ]);
  const expected = decrypt(secret?.value_enc);
  const got = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!channel || !channel.active || channel.status !== "conectado" || !expected || !same(got, expected)) return new Response(null, { status: 401 });

  const body = await request.json().catch(() => null);
  const msg = telegram.parse(body);
  if (!msg) return Response.json({ ok: true }); // outros tipos de atualização: nada a fazer
  after(async () => {
    const auth = await channelAuth(channel);
    if (!auth) return;
    try {
      await handleInbound(channel, telegram, auth, msg);
    } catch (e) {
      console.error("telegram: falha ao processar", channel.id, e instanceof Error ? e.message : e);
    }
  });
  return Response.json({ ok: true });
}
