import { gatewayCredentialState } from "@/lib/gateway/connection";
import type { GatewayAccess } from "@/lib/gateway/driver";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Acesso às rotas do gateway por canal (F44): /qr e /status passam EXATAMENTE por aqui. O client_id vem SÓ do canal encontrado pela sessão do usuário (RLS),
// nunca da URL, do corpo nem do cabeçalho. A credencial do gateway nunca sai do servidor. Respostas sempre com no-store (o QR é uma senha de login).
export const gatewayReply = (body: Record<string, unknown>, status = 200, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", ...extra } });

export type GatewayChannelAccess =
  | { ok: false; res: Response }
  | { ok: true; db: ReturnType<typeof createAdminClient>; ref: { clientId: string; channelId: string }; creds: GatewayAccess; status: string; ensaio: boolean };

export async function authorizeGatewayChannel(channelId: string): Promise<GatewayChannelAccess> {
  const fail = (body: Record<string, unknown>, status: number) => ({ ok: false as const, res: gatewayReply(body, status) });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(channelId)) return fail({ error: "Canal não encontrado" }, 404);

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return fail({ error: "Entre na sua conta" }, 401);

  // Pela sessão: se o canal não for de uma empresa do usuário, a regra de acesso do banco devolve nada.
  const { data: channel } = await supabase.from("channels").select("id, client_id, kind, settings").eq("id", channelId).maybeSingle();
  if (!channel || channel.kind !== "whatsapp_gateway") return fail({ error: "Canal não encontrado" }, 404);
  const { data: perms } = await supabase.rpc("my_perms", { target: channel.client_id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) return fail({ error: "Sem permissão" }, 403);

  const db = createAdminClient();
  const { data: inst } = await db.from("gateway_instances").select("id, status").eq("client_id", channel.client_id).eq("channel_id", channel.id).maybeSingle();
  if (!inst) return fail({ error: "Este canal ainda não tem instância" }, 404);
  const ref = { clientId: channel.client_id, channelId: channel.id };
  // 409 com o motivo em `code`: "ausente" (sem registro) ou "ilegivel" (há registro, mas a chave atual não o abre). Quem só repassa o status HTTP continua igual.
  const cred = await gatewayCredentialState(db, ref);
  if (cred.status !== "ok") return fail({ error: "Credencial do gateway indisponível", code: `credencial_${cred.status}` }, 409);
  const creds = cred.creds;
  return { ok: true, db, ref, creds, status: inst.status, ensaio: channel.settings?.f44_ensaio === true };
}

// Limite simples por canal para pedir QR (connect): no máximo 1 a cada 5 s. Em memória do processo: vale por instância do servidor, sem tabela nem Redis
// (proteção contra clique/laço repetido, não contra abuso distribuído). Só conta quando o connect é de fato chamado.
const QR_MIN_INTERVAL_MS = 5000;
const lastQr = new Map<string, number>();
export const resetQrRateLimit = () => lastQr.clear(); // só para os testes
export function qrRateLimit(channelId: string, now = Date.now()): number {
  const last = lastQr.get(channelId);
  if (last !== undefined && now - last < QR_MIN_INTERVAL_MS) return Math.ceil((QR_MIN_INTERVAL_MS - (now - last)) / 1000);
  lastQr.set(channelId, now);
  if (lastQr.size > 1000) for (const [k, t] of lastQr) if (now - t >= QR_MIN_INTERVAL_MS) lastQr.delete(k);
  return 0;
}

// Limite por canal para o código de pareamento (rota /codigo). Começar (com número): 1 a cada 60 s, porque cada pedido novo encerra o anterior e o WhatsApp
// bloqueia por um tempo quem tenta parear muitas vezes. Ler o código atual: 1 a cada 3 s. Em memória do processo, como o do QR.
const PAIR_START_MS = 60_000, PAIR_READ_MS = 3000;
const lastPair = new Map<string, number>();
export const resetPairingRateLimit = () => lastPair.clear(); // só para os testes
export function pairingRateLimit(channelId: string, starting: boolean, now = Date.now()): number {
  const key = `${starting ? "start" : "read"}:${channelId}`;
  const min = starting ? PAIR_START_MS : PAIR_READ_MS;
  const last = lastPair.get(key);
  if (last !== undefined && now - last < min) return Math.ceil((min - (now - last)) / 1000);
  lastPair.set(key, now);
  if (lastPair.size > 2000) for (const [k, t] of lastPair) if (now - t >= PAIR_START_MS) lastPair.delete(k);
  return 0;
}

// Número digitado na tela -> só dígitos com DDI. 10 ou 11 dígitos = número brasileiro sem DDI (DDD + número): ganha o 55.
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 40) return null;
  const d = raw.replace(/\D/g, "");
  const full = d.length === 10 || d.length === 11 ? `55${d}` : d;
  return /^\d{12,15}$/.test(full) ? full : null;
}
