// Destino de um envio sob o modo teste (F16/F17). Regra única, usada pela resposta da IA (core.ts: reply) e por deliverToChannel.
// Modo teste desligado: o envio segue como veio. Ligado: vai ao destino de teste do canal com a etiqueta, ou é bloqueado se não houver destino.
// Exceção estreita do ensaio F44 (f44-ensaio.ts): só no canal de ensaio da empresa de teste, fora de produção, e só para quem já escreveu.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChannelAdapter, ChannelAuth, Outbound, SendResult } from "@/lib/channels/adapter";
import { ensaioDirectDelivery } from "@/lib/f44-ensaio";
import { redirectFor, type TestMode } from "@/lib/test-mode";

// reactive: a resposta a uma mensagem que o PRÓPRIO contato acabou de mandar nesta conversa (só core.ts, reply: quem responde é a IA, o destino é o remetente da
// mensagem recebida). Volta ao remetente pelo mesmo canal, sem modo teste. Todo envio proativo (máquinas, campanhas, lembretes, NPS, equipe pelo painel) NUNCA passa
// `reactive`: segue o modo teste de sempre (deliverToChannel).
// transactionalDirect: decidido SÓ por deliverToChannel (nunca por quem chama): Confirmação 24h/Lembrete 1h da empresa listada em TEST_MODE_DIRECT_CLIENT_IDS, no canal gateway, para
// contato com entrada real pelo webhook. Mesmo efeito de `reactive` aqui (vai direto ao contato), mas por um caminho com conferências próprias.
export type OutboundTarget = { clientId: string; conversationId: string; channel: { id: string; kind: string; settings?: unknown }; to: string; label?: string | null; reactive?: boolean; transactionalDirect?: boolean };
export type OutboundDecision = { ok: true; to: string; tag: string | null } | { ok: false; error: string };

export async function decideOutbound(db: SupabaseClient, testMode: TestMode | null, t: OutboundTarget): Promise<OutboundDecision> {
  if (t.reactive || t.transactionalDirect) return { ok: true, to: t.to, tag: null };
  const direct = testMode ? await ensaioDirectDelivery(db, t.channel, t.clientId, t.conversationId) : false;
  const redirect = direct ? null : redirectFor(testMode, t.channel.kind, t.to, t.label);
  if (!redirect) return { ok: true, to: t.to, tag: null };
  return redirect.ok ? { ok: true, to: redirect.to, tag: redirect.tag } : { ok: false, error: redirect.error };
}

// blocked: o modo teste (ou a falta de destino de teste) impediu o envio de propósito; não é falha de entrega.
export type ReplyResult = SendResult | { ok: false; error: string; blocked: true };

// A equipe assume só quando o envio falhou de verdade (não o bloqueio de propósito do modo teste) e o cliente ainda não recebeu resposta nesta mensagem.
export const needsHandoffAfterSend = (sent: ReplyResult, answered: boolean) => !sent.ok && !("blocked" in sent) && !answered;

export const tagged = (tag: string | null, text: string) => (tag ? `${tag} ${text}`.trim() : text);

// Envio da resposta da IA: texto, ou áudio com a legenda (e o texto à parte quando não cabe na legenda). Bloqueado = nada é enviado.
export async function sendReply(
  db: SupabaseClient, adapter: ChannelAdapter, auth: ChannelAuth, testMode: TestMode | null,
  target: OutboundTarget, out: string, voice: { data: Uint8Array; mime: string; filename: string } | null, fitsCaption: boolean,
): Promise<ReplyResult> {
  const d = await decideOutbound(db, testMode, target);
  if (!d.ok) return { ok: false, error: d.error, blocked: true };
  const text = (t: string): Outbound => ({ text: tagged(d.tag, t) });
  if (!voice) return adapter.send(auth, d.to, text(out));
  const sent = await adapter.send(auth, d.to, { ...text(fitsCaption ? out : ""), audio: voice });
  if (sent.ok && !fitsCaption) await adapter.send(auth, d.to, text(out));
  return sent;
}

// Nova tentativa da resposta da IA em falha TEMPORÁRIA do canal (429/5xx da Meta ou do gateway: "transient" = o canal recusou, nada saiu). Só neste caso e só na mesma requisição, com
// esperas curtas (2 s e 6 s: a requisição do webhook vive até 60 s). NUNCA repete "uncertain" (tempo esgotado: pode ter chegado), "window", falha definitiva nem o bloqueio do modo teste.
export const REPLY_RETRY_WAITS_MS = [2000, 6000] as const;
export async function sendReplyWithRetry(
  send: () => Promise<ReplyResult>, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<ReplyResult> {
  let sent = await send();
  for (const ms of REPLY_RETRY_WAITS_MS) {
    if (sent.ok || "blocked" in sent || !("reason" in sent) || sent.reason !== "transient") return sent;
    await wait(ms);
    sent = await send();
  }
  return sent;
}
