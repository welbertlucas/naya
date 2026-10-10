import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { parseWhatsApp, validWhatsAppSignature, whatsapp, whatsappVerifyTokens } from "@/lib/channels/whatsapp";
import { channelAuth, handleInbound, recordDelivery } from "@/lib/core";
import { createAdminClient } from "@/lib/supabase/admin";

// Webhook do WhatsApp: um endereço só para o app da Naya na Meta. O Phone Number ID de cada aviso diz o canal (e a empresa).
// Confere a assinatura no corpo original, responde na hora e processa depois; repetidas são ignoradas pelo id (wamid).
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Cadastro do webhook na Meta: ela manda a senha de verificação e espera o "challenge" de volta.
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const given = q.get("hub.verify_token") ?? "";
  const ok = whatsappVerifyTokens().map((expected) => same(given, expected)).some(Boolean); // percorre todas: sem parar na primeira
  if (q.get("hub.mode") !== "subscribe" || !ok) return new Response(null, { status: 403 });
  return new Response(q.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } });
}

export async function POST(request: Request) {
  const secret = process.env.META_APP_SECRET;
  if (!secret) {
    console.error("whatsapp: META_APP_SECRET não configurado");
    return new Response(null, { status: 503 });
  }
  const raw = new Uint8Array(await request.arrayBuffer());
  if (!validWhatsAppSignature(raw, request.headers.get("x-hub-signature-256"), secret)) return new Response(null, { status: 401 });
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response(null, { status: 400 }); }

  const batches = parseWhatsApp(body);
  if (!batches.length) return Response.json({ ok: true });
  const { data: channels } = await createAdminClient().from("channels").select("id, client_id, kind, external_id, status, active")
    .eq("kind", "whatsapp").in("external_id", [...new Set(batches.map((b) => b.phoneNumberId))]);
  after(async () => {
    for (const b of batches) {
      const channel = channels?.find((c) => c.external_id === b.phoneNumberId && c.active && c.status === "conectado");
      if (!channel) continue; // número que não está conectado a nenhuma empresa
      for (const s of b.statuses) await recordDelivery(channel.id, s).catch(() => undefined);
      if (!b.messages.length) continue;
      const auth = await channelAuth(channel);
      if (!auth) continue;
      for (const msg of b.messages) {
        try {
          await handleInbound(channel, whatsapp, auth, msg);
        } catch (e) {
          console.error("whatsapp: falha ao processar", channel.id, e instanceof Error ? e.message : e);
        }
      }
    }
  });
  return Response.json({ ok: true });
}
