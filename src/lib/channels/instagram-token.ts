import "server-only";
import { instagramRefreshToken } from "@/lib/channels/instagram";
import { encrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

// O token do Instagram dura 60 dias e só pode ser renovado depois de 24 h de vida. Sem agendador novo (custo zero): quando chega mensagem de uma
// conta cujo token vence em menos de 20 dias, o webhook renova ali mesmo, depois de responder à Meta. Conta parada por mais de 60 dias precisa reconectar.
export const REFRESH_WITHIN_MS = 20 * 24 * 3600 * 1000;
export const MIN_AGE_MS = 24 * 3600 * 1000;

export function tokenRefreshDue(settings: unknown, now = Date.now()): boolean {
  const s = (settings ?? {}) as { token_expires_at?: string; token_issued_at?: string };
  const exp = s.token_expires_at ? Date.parse(s.token_expires_at) : NaN, issued = s.token_issued_at ? Date.parse(s.token_issued_at) : NaN;
  if (!Number.isFinite(exp)) return false; // sem data conhecida: não mexe
  if (Number.isFinite(issued) && now - issued < MIN_AGE_MS) return false;
  return exp - now < REFRESH_WITHIN_MS;
}

export async function refreshInstagramToken(channel: { id: string; client_id: string; settings: unknown }, token: string): Promise<boolean> {
  const r = await instagramRefreshToken(token);
  if (!r.ok) { console.error("instagram: renovação do token falhou", channel.id); return false; }
  const db = createAdminClient(), now = Date.now();
  await db.from("secrets").upsert(
    { client_id: channel.client_id, owner_kind: "channel", owner_id: channel.id, name: "bot_token", value_enc: encrypt(r.token), updated_at: new Date(now).toISOString() },
    { onConflict: "client_id,owner_kind,owner_id,name" },
  );
  await db.from("channels").update({ settings: { ...((channel.settings as object) ?? {}), token_issued_at: new Date(now).toISOString(), token_expires_at: new Date(now + r.expiresIn * 1000).toISOString() } }).eq("id", channel.id).eq("client_id", channel.client_id);
  return true;
}
