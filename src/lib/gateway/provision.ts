import { randomBytes, randomUUID } from "node:crypto";
import { parseGatewayCreds, type GatewayDriver } from "@/lib/gateway/driver";
import { getGatewayDriver } from "@/lib/gateway/registry";
import { decrypt, encrypt } from "@/lib/secrets";
import type { createAdminClient } from "@/lib/supabase/admin";

// Provisionamento do WhatsApp pelo gateway (F44): cria/reaproveita canal, instância, credenciais e webhook de UMA empresa. Só servidor.
// O client_id é argumento do chamador (que o tira da sessão, como channel-access.ts); nada aqui lê empresa de entrada do navegador.
// Idempotente e RETOMÁVEL: o que mora no banco (canal, gateway_instances, credencial) é gravado ANTES de tocar no gateway, e cada passo olha o que já existe.
// Nunca apaga nada (nem a instância do gateway) quando um passo falha: o estado fica recuperável e a próxima chamada continua de onde parou.
// Nada devolvido, logado ou lançado carrega token, segredo do webhook, chave de administração nem URL do gateway.
type Db = ReturnType<typeof createAdminClient>;
type Env = Record<string, string | undefined>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "host.docker.internal"]);
const WEBHOOK_PATH = "/api/webhooks/gateway";

export type ProvisionConfig = { baseUrl: string; adminKey: string; webhookBase: string };
export type ProvisionStep = "config" | "empresa" | "canal" | "instancia" | "credencial" | "gateway" | "webhook";
export type ProvisionResult =
  | { ok: true; channelId: string; instanceName: string; instanceCreated: boolean; webhookConfigured: true }
  | { ok: false; step: ProvisionStep; error: string; channelId?: string };

const publicHttps = (v: string | undefined) => {
  try { const u = new URL(v ?? ""); return u.protocol === "https:" && !LOCAL_HOSTS.has(u.hostname) ? u.origin : null; } catch { return null; }
};

// Variáveis SÓ do servidor (nunca NEXT_PUBLIC_): GATEWAY_BASE_URL (onde a Naya fala com o gateway), GATEWAY_ADMIN_KEY (chave global, só para criar instâncias)
// e GATEWAY_WEBHOOK_BASE_URL (endereço que o GATEWAY usa para chamar a Naya; pode ser diferente do público, ex.: http://host.docker.internal:3000 no Mac).
// Sem a do webhook, usa NEXT_PUBLIC_SITE_URL só se for https público (localhost não serve: o gateway não o alcança). Sem endereço utilizável: para ANTES de criar qualquer coisa.
export function gatewayProvisionConfig(env: Env = process.env): { ok: true; config: ProvisionConfig } | { ok: false; error: string } {
  const baseUrl = (env.GATEWAY_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const adminKey = (env.GATEWAY_ADMIN_KEY ?? "").trim();
  if (!/^https?:\/\/[^\s/]+/.test(baseUrl) || adminKey.length < 16) return { ok: false, error: "O gateway do WhatsApp não está configurado neste servidor" };
  let webhookBase: string | null = null;
  const explicit = (env.GATEWAY_WEBHOOK_BASE_URL ?? "").trim();
  if (explicit) {
    try {
      const u = new URL(explicit);
      const local = LOCAL_HOSTS.has(u.hostname) && (env.VERCEL_ENV ?? "") !== "production" && (env.VERCEL_ENV ?? "") !== "preview";
      if (u.protocol === "https:" || (u.protocol === "http:" && local)) webhookBase = u.origin;
    } catch { /* inválido: cai no erro abaixo */ }
  } else webhookBase = publicHttps(env.NEXT_PUBLIC_SITE_URL);
  if (!webhookBase) return { ok: false, error: "Falta um endereço público (https) para o gateway avisar a Naya das mensagens" };
  return { ok: true, config: { baseUrl, adminKey, webhookBase } };
}

const isEnsaio = (settings: unknown) => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).f44_ensaio === true;

export async function provisionGatewayChannel(
  db: Db, input: { clientId: string; config: ProvisionConfig }, driver: GatewayDriver = getGatewayDriver("evolution"),
): Promise<ProvisionResult> {
  const { clientId, config } = input;
  const fail = (step: ProvisionStep, error: string, channelId?: string): ProvisionResult => {
    console.error("gateway: provisionamento parou em", step, channelId ?? "-"); // só o passo e o id do canal
    return { ok: false, step, error, channelId };
  };
  if (!UUID.test(clientId)) return fail("empresa", "Empresa inválida");
  const { data: client } = await db.from("clients").select("id").eq("id", clientId).maybeSingle();
  if (!client) return fail("empresa", "Empresa não encontrada");

  // 1. Canal: o da empresa que já existe (o mais antigo que não seja de ensaio) ou um novo. Canal de ensaio nunca é reaproveitado aqui.
  const { data: existing, error: listErr } = await db.from("channels").select("id, settings, created_at").eq("client_id", clientId).eq("kind", "whatsapp_gateway").order("created_at");
  if (listErr) return fail("canal", "Não foi possível ler os canais");
  let channelId = (existing ?? []).find((c) => !isEnsaio(c.settings))?.id as string | undefined;
  if (!channelId) {
    channelId = randomUUID();
    const { error } = await db.from("channels").insert({ id: channelId, client_id: clientId, kind: "whatsapp_gateway", name: "WhatsApp pelo celular", external_id: `gw-${channelId}`, status: "desconectado", active: true, settings: {} });
    if (error) return fail("canal", "Não foi possível criar o canal");
  }

  // 2. gateway_instances (fonte da verdade da conexão). O nome da instância é derivado do canal: uma nova tentativa acha a mesma instância.
  const { data: gi } = await db.from("gateway_instances").select("id, instance_name").eq("client_id", clientId).eq("channel_id", channelId).maybeSingle();
  let instanceName = gi?.instance_name as string | undefined;
  if (!gi) {
    instanceName = `naya-${channelId}`;
    const { error } = await db.from("gateway_instances").insert({ client_id: clientId, channel_id: channelId, driver: driver.name, instance_name: instanceName, status: "desconectado" });
    if (error) return fail("instancia", "Não foi possível registrar a instância", channelId);
  }
  if (!instanceName) return fail("instancia", "Instância sem nome", channelId);

  // 3. Credenciais, gravadas ANTES de criar a instância no gateway (senão uma falha deixaria uma instância cujo token ninguém conhece).
  // Já existem: reaproveita (o token é o da instância que o gateway já conhece). Só o endereço do gateway acompanha a configuração atual.
  const { data: rows } = await db.from("secrets").select("name, value_enc").eq("client_id", clientId).eq("owner_kind", "channel").eq("owner_id", channelId).in("name", ["bot_token", "webhook_secret"]);
  const saved = new Map((rows ?? []).map((r) => [r.name as string, r.value_enc as string]));
  const put = (name: string, value: string) => db.from("secrets").upsert(
    { client_id: clientId, owner_kind: "channel", owner_id: channelId, name, value_enc: encrypt(value), updated_at: new Date().toISOString() },
    { onConflict: "client_id,owner_kind,owner_id,name" },
  );
  let creds;
  try {
    if (saved.has("bot_token")) {
      creds = parseGatewayCreds(decrypt(saved.get("bot_token")));
      if (!creds || creds.instance !== instanceName) return fail("credencial", "A credencial gravada do canal não confere com a instância", channelId);
      if (creds.baseUrl !== config.baseUrl) {
        creds = { ...creds, baseUrl: config.baseUrl };
        if ((await put("bot_token", JSON.stringify(creds))).error) return fail("credencial", "Não foi possível gravar a credencial", channelId);
      }
    } else {
      creds = { baseUrl: config.baseUrl, instance: instanceName, token: randomBytes(24).toString("hex") };
      if ((await put("bot_token", JSON.stringify(creds))).error) return fail("credencial", "Não foi possível gravar a credencial", channelId);
    }
    let webhookSecret = saved.has("webhook_secret") ? decrypt(saved.get("webhook_secret")) : null;
    if (!webhookSecret || webhookSecret.length < 24) {
      webhookSecret = randomBytes(32).toString("base64url");
      if ((await put("webhook_secret", webhookSecret)).error) return fail("credencial", "Não foi possível gravar o segredo do webhook", channelId);
    }

    // 4. Instância no gateway (reaproveita se já existe com este token) e 5. webhook (sobrescrever é seguro).
    const made = await driver.createInstance({ ...creds, adminKey: config.adminKey });
    if (!made.ok) return fail("gateway", made.error, channelId);
    const hook = await driver.setWebhook(creds, { url: `${config.webhookBase}${WEBHOOK_PATH}`, secret: webhookSecret, events: ["message", "connection"] });
    if (!hook.ok) return fail("webhook", hook.error, channelId);
    return { ok: true, channelId, instanceName, instanceCreated: made.data.created, webhookConfigured: true };
  } catch {
    return fail("credencial", "Não foi possível ler ou gravar as credenciais do canal", channelId); // sem a mensagem original: pode citar valores
  }
}
