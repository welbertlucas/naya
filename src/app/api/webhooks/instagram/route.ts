import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { instagram, instagramVerifyTokens, instagramWebhookSecrets, parseInstagram, validInstagramWebhookSignature } from "@/lib/channels/instagram";
import { refreshInstagramToken, tokenRefreshDue } from "@/lib/channels/instagram-token";
import { channelCredential, handleInbound } from "@/lib/core";
import { createAdminClient } from "@/lib/supabase/admin";

// Webhook do Instagram Direct: um endereço só para o app da Naya na Meta. O id da conta (entry.id) de cada aviso diz o canal (e a empresa).
// Confere a assinatura no corpo original, responde na hora e processa depois; repetidas são ignoradas pelo id da mensagem (mid).
export const maxDuration = 60;

// Logs de recebimento: dizem o que aconteceu com cada aviso, sem token, texto de mensagem nem dados de quem escreveu. A conta aparece só pelos 4 últimos dígitos.
const tail = (id: string) => `…${id.slice(-4)}`;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Cadastro do webhook na Meta: ela manda a senha de verificação e espera o "challenge" de volta.
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const given = q.get("hub.verify_token") ?? "";
  const ok = instagramVerifyTokens().map((expected) => same(given, expected)).some(Boolean); // percorre todas: sem parar na primeira
  if (q.get("hub.mode") !== "subscribe" || !ok) return new Response(null, { status: 403 });
  return new Response(q.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } });
}

export async function POST(request: Request) {
  if (!instagramWebhookSecrets().length) {
    console.error("instagram: INSTAGRAM_APP_SECRET/META_APP_SECRET não configurado");
    return new Response(null, { status: 503 });
  }
  const raw = new Uint8Array(await request.arrayBuffer());
  const signature = request.headers.get("x-hub-signature-256");
  if (!validInstagramWebhookSignature(raw, signature)) {
    console.warn("instagram: aviso recusado (401), assinatura ausente ou inválida", { assinatura: signature ? "presente" : "ausente", bytes: raw.length });
    return new Response(null, { status: 401 });
  }
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response(null, { status: 400 }); }

  const batches = parseInstagram(body);
  if (!batches.length) {
    const b = body as { object?: unknown; entry?: { messaging?: unknown[] }[] } | null;
    console.warn("instagram: aviso válido sem mensagem para tratar", {
      object: typeof b?.object === "string" ? b.object.slice(0, 20) : null,
      entradas: Array.isArray(b?.entry) ? b.entry.length : 0,
      eventos: Array.isArray(b?.entry) ? b.entry.reduce((n, e) => n + (Array.isArray(e?.messaging) ? e.messaging.length : 0), 0) : 0,
    });
    return Response.json({ ok: true });
  }
  const { data: channels } = await createAdminClient().from("channels").select("id, client_id, kind, external_id, status, active, settings")
    .eq("kind", "instagram").in("external_id", [...new Set(batches.map((b) => b.accountId))]);
  const targets = batches.map((b) => ({ b, channel: channels?.find((c) => c.external_id === b.accountId && c.active && c.status === "conectado") }));
  // Igual ao WhatsApp: credencial existente mas ilegível neste ambiente → 503, a Meta tenta de novo (repetir é seguro: o mid evita duplicar).
  const resolved = await Promise.all(targets.map(async (t) => ({ ...t, cred: t.channel ? await channelCredential(t.channel) : null })));
  const retry = resolved.some((t) => t.cred?.status === "unreadable");
  for (const t of resolved) {
    if (!t.channel) console.warn("instagram: aviso para conta sem canal conectado", { conta: tail(t.b.accountId), mensagens: t.b.messages.length });
  }
  console.info("instagram: aviso recebido", { contas: resolved.length, mensagens: resolved.reduce((n, t) => n + t.b.messages.length, 0) });
  after(async () => {
    for (const { b, channel, cred } of resolved) {
      if (!channel || !cred) continue; // conta que não está conectada a nenhuma empresa
      if (cred.status === "missing") { console.error("instagram: canal sem credencial", channel.id); continue; }
      if (cred.status === "unreadable") { console.error("instagram: credencial ilegível, aguardando nova entrega", channel.id); continue; }
      let auth = cred.auth;
      if (tokenRefreshDue(channel.settings)) {
        const renewed = await refreshInstagramToken(channel, auth.token).then(async (ok) => (ok ? await channelCredential(channel) : null)).catch(() => null);
        if (renewed?.status === "ok") auth = renewed.auth;
      }
      for (const msg of b.messages) {
        try {
          await handleInbound(channel, instagram, auth, msg);
        } catch (e) {
          console.error("instagram: falha ao processar", channel.id, e instanceof Error ? e.message : e);
        }
      }
    }
  });
  if (retry) return new Response(null, { status: 503 });
  return Response.json({ ok: true });
}
