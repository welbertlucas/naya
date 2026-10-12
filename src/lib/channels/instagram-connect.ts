import "server-only";
import {
  type InstagramConfig, instagramAccountInfo, instagramExchangeCode, instagramSubscribe, instagramUnsubscribe, INSTAGRAM_SCOPES,
} from "@/lib/channels/instagram";
import { signLink, validLinkToken } from "@/lib/link-secret";
import { channelAuth } from "@/lib/core";
import { encrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Conexão da conta do Instagram por login oficial. O "state" que vai e volta pela Meta leva empresa (slug), usuário e hora, assinados com a chave de link:
// só quem iniciou a conexão, logado, na mesma empresa e em até 10 minutos, consegue concluir. O client_id nunca vem da Meta nem do navegador.
const STATE_TTL_MS = 10 * 60 * 1000;

export function signInstagramState(slug: string, userId: string, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ s: slug, u: userId, t: now })).toString("base64url");
  return `${payload}.${signLink(`instagram-connect:${payload}`)}`;
}
export function readInstagramState(state: string | null, now = Date.now()): { slug: string; userId: string } | null {
  const [payload, token] = (state ?? "").split(".");
  if (!payload || !token || !validLinkToken(`instagram-connect:${payload}`, token)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString()) as { s?: string; u?: string; t?: number };
    return typeof p.s === "string" && typeof p.u === "string" && typeof p.t === "number" && now - p.t >= 0 && now - p.t <= STATE_TTL_MS ? { slug: p.s, userId: p.u } : null;
  } catch { return null; }
}

// Usuário logado + empresa pelo slug (RLS) + permissão "configuracoes". null = sem acesso.
export async function instagramSessionContext(slug: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) return null;
  const { data: perms } = await supabase.rpc("my_perms", { target: client.id });
  const list = (perms as string[] | null) ?? [];
  return list.includes("*") || list.includes("configuracoes") ? { userId: user.id, client } : null;
}

export async function connectInstagramAccount(cfg: InstagramConfig, clientId: string, code: string): Promise<{ ok: true; username: string } | { ok: false; message: string }> {
  const ex = await instagramExchangeCode(cfg, code);
  if (!ex.ok) return { ok: false, message: `A Meta não concluiu o login (${ex.error}). Tente conectar de novo.` };
  if (ex.scopes.length && !INSTAGRAM_SCOPES.every((s) => ex.scopes.includes(s))) return { ok: false, message: "Faltou aceitar a permissão de mensagens no login do Instagram. Conecte de novo e aceite tudo." };
  const info = await instagramAccountInfo(ex.token);
  if (!info.ok) return { ok: false, message: `Não foi possível ler a conta do Instagram (${info.error}).` };
  const accountId = info.data.user_id ?? info.data.id;
  if (!accountId || !/^\d{5,25}$/.test(accountId)) return { ok: false, message: "A Meta não informou o id da conta do Instagram." };
  if (info.data.account_type && !["BUSINESS", "MEDIA_CREATOR"].includes(info.data.account_type)) return { ok: false, message: "Essa conta do Instagram não é profissional. No Instagram, mude para conta profissional (comercial ou criador) e conecte de novo." };

  const admin = createAdminClient();
  const { data: existing } = await admin.from("channels").select("id, client_id").eq("kind", "instagram").eq("external_id", accountId).maybeSingle();
  if (existing && existing.client_id !== clientId) return { ok: false, message: "Essa conta do Instagram já está conectada em outra empresa." };
  const now = Date.now();
  const username = info.data.username ?? "Instagram";
  const row = {
    name: `@${username}`, status: "conectado", active: true,
    settings: { username, account_type: info.data.account_type ?? null, scopes: ex.scopes, token_issued_at: new Date(now).toISOString(), token_expires_at: new Date(now + ex.expiresIn * 1000).toISOString() },
  };
  const channelId = existing?.id ?? (await admin.from("channels").insert({ client_id: clientId, kind: "instagram", external_id: accountId, ...row }).select("id").single()).data?.id;
  if (!channelId) return { ok: false, message: "Não foi possível salvar o canal." };
  if (existing) await admin.from("channels").update(row).eq("id", channelId).eq("client_id", clientId);
  await admin.from("secrets").upsert(
    { client_id: clientId, owner_kind: "channel", owner_id: channelId, name: "bot_token", value_enc: encrypt(ex.token), updated_at: new Date(now).toISOString() },
    { onConflict: "client_id,owner_kind,owner_id,name" },
  );
  const sub = await instagramSubscribe(ex.token);
  if (!sub.ok) {
    await admin.from("channels").update({ status: "erro" }).eq("id", channelId).eq("client_id", clientId);
    return { ok: false, message: `A conta foi salva, mas a Meta não ligou os avisos de mensagem (${sub.error}). Tente conectar de novo.` };
  }
  return { ok: true, username };
}

// Desconectar: desliga os avisos na Meta (melhor esforço), apaga o token e marca o canal. As conversas continuam guardadas.
export async function disconnectInstagramChannel(clientId: string, channelId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: channel } = await admin.from("channels").select("id, external_id").eq("id", channelId).eq("client_id", clientId).eq("kind", "instagram").maybeSingle();
  if (!channel) return false;
  const auth = await channelAuth(channel).catch(() => null);
  if (auth) await instagramUnsubscribe(auth.token).catch(() => undefined);
  await admin.from("secrets").delete().eq("client_id", clientId).eq("owner_kind", "channel").eq("owner_id", channel.id);
  await admin.from("channels").update({ status: "desconectado" }).eq("id", channel.id).eq("client_id", clientId);
  return true;
}
