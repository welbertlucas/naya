// Destino de um envio sob o modo teste (F16/F17). Regra única, usada pela resposta da IA (core.ts: reply) e por deliverToChannel.
// Modo teste desligado: o envio segue como veio. Ligado: vai ao destino de teste do canal com a etiqueta, ou é bloqueado se não houver destino.
// Exceção estreita do ensaio F44 (f44-ensaio.ts): só no canal de ensaio da empresa de teste, fora de produção, e só para quem já escreveu.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChannelAdapter, ChannelAuth, Outbound, SendResult } from "@/lib/channels/adapter";
import { ensaioDirectDelivery } from "@/lib/f44-ensaio";
import { redirectFor, type TestMode } from "@/lib/test-mode";

export type OutboundTarget = { clientId: string; conversationId: string; channel: { id: string; kind: string; settings?: unknown }; to: string; label?: string | null };
export type OutboundDecision = { ok: true; to: string; tag: string | null } | { ok: false; error: string };

export async function decideOutbound(db: SupabaseClient, testMode: TestMode | null, t: OutboundTarget): Promise<OutboundDecision> {
  const direct = testMode ? await ensaioDirectDelivery(db, t.channel, t.clientId, t.conversationId) : false;
  const redirect = direct ? null : redirectFor(testMode, t.channel.kind, t.to, t.label);
  if (!redirect) return { ok: true, to: t.to, tag: null };
  return redirect.ok ? { ok: true, to: redirect.to, tag: redirect.tag } : { ok: false, error: redirect.error };
}

export const tagged = (tag: string | null, text: string) => (tag ? `${tag} ${text}`.trim() : text);

// Envio da resposta da IA: texto, ou áudio com a legenda (e o texto à parte quando não cabe na legenda). Bloqueado = nada é enviado.
export async function sendReply(
  db: SupabaseClient, adapter: ChannelAdapter, auth: ChannelAuth, testMode: TestMode | null,
  target: OutboundTarget, out: string, voice: { data: Uint8Array; mime: string; filename: string } | null, fitsCaption: boolean,
): Promise<SendResult> {
  const d = await decideOutbound(db, testMode, target);
  if (!d.ok) return { ok: false, error: d.error };
  const text = (t: string): Outbound => ({ text: tagged(d.tag, t) });
  if (!voice) return adapter.send(auth, d.to, text(out));
  const sent = await adapter.send(auth, d.to, { ...text(fitsCaption ? out : ""), audio: voice });
  if (sent.ok && !fitsCaption) await adapter.send(auth, d.to, text(out));
  return sent;
}
