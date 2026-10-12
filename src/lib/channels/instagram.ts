// Adaptador do Instagram Direct pela API oficial da Meta ("Instagram API with Instagram Login"): a empresa conecta a PRÓPRIA conta profissional
// por login do Instagram, sem Página do Facebook e sem conta de anúncios. Uma conta por canal: channels.external_id guarda o id da conta profissional
// (o mesmo que a Meta manda em entry[].id no webhook). O app da Naya tem um webhook só (/api/webhooks/instagram).
// A Meta assina o corpo com a chave secreta do app do Instagram (INSTAGRAM_APP_SECRET) no cabeçalho X-Hub-Signature-256.
// Só API oficial: nada de scraping, login simulado nem sessão não oficial.
import { createHmac, timingSafeEqual } from "node:crypto";
import { INSTAGRAM_WINDOW } from "@/lib/channels/reply-window";
import { type ChannelAdapter, type ChannelAuth, type Inbound, type SendFailure } from "@/lib/channels/adapter";
import { linkSigningSecret, linkVerifySecrets } from "@/lib/link-secret";

const GRAPH = "https://graph.instagram.com/v25.0";
export const INSTAGRAM_SCOPES = ["instagram_business_basic", "instagram_business_manage_messages"] as const;
export const INSTAGRAM_WEBHOOK_FIELDS = "messages";
// A Meta limita o texto a 1000 bytes (UTF-8), e não a 1000 caracteres: acentos e emojis ocupam mais de um byte.
export const INSTAGRAM_MAX_BYTES = 1000;

type GraphResult<T> = { ok: true; data: T } | { ok: false; error: string; reason?: SendFailure };
type GraphError = { error?: { message?: string; code?: number; error_subcode?: number } };

// Fora da janela de 24h a Meta recusa com o código 10 e o subcódigo 2534022. Classifica pelos números e pelo status HTTP, nunca pelo texto.
export function classifyInstagramFailure(httpStatus: number | null, code: number | null | undefined, subcode?: number | null): SendFailure | undefined {
  if (code === 10 && subcode === 2534022) return "window";
  if (httpStatus === 429 || (httpStatus !== null && httpStatus >= 500)) return "transient";
  return undefined; // 4xx e demais: definitivo
}

async function graph<T>(token: string, path: string, init: { method?: string; json?: unknown; query?: Record<string, string> } = {}): Promise<GraphResult<T>> {
  const url = new URL(path.startsWith("https://") ? path : `${GRAPH}/${path}`);
  for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: init.method ?? (init.json ? "POST" : "GET"),
    headers: { authorization: `Bearer ${token}`, ...(init.json ? { "content-type": "application/json" } : {}) },
    body: init.json ? JSON.stringify(init.json) : undefined,
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!res) return { ok: false, error: "A Meta não respondeu a tempo. A mensagem pode ter sido entregue: confira com o cliente antes de reenviar.", reason: "uncertain" }; // pode ter chegado até a Meta: nunca reenviar sozinho
  const data = (await res.json().catch(() => ({}))) as T & GraphError;
  if (res.ok && !data.error) return { ok: true, data };
  const e = data.error;
  const reason = classifyInstagramFailure(res.status, e?.code, e?.error_subcode);
  return { ok: false, error: e ? `${e.code ?? res.status}: ${e.message ?? "erro"}` : `HTTP ${res.status}`, ...(reason ? { reason } : {}) };
}

// Mensagens que chegam -----------------------------------------------------------------------
type IgAttachment = { type?: string; payload?: { url?: string } };
type IgMessaging = {
  sender?: { id?: string }; recipient?: { id?: string };
  message?: { mid?: string; text?: string; attachments?: IgAttachment[]; is_echo?: boolean; is_self?: boolean; is_deleted?: boolean; is_unsupported?: boolean };
};
export type IgBatch = { accountId: string; messages: Inbound[] };

export function parseInstagramMessage(m: IgMessaging, accountId: string): Inbound | null {
  const msg = m.message, who = m.sender?.id;
  if (!msg?.mid || !who || who === accountId) return null; // sem id, ou a própria conta falando: nunca é mensagem de cliente
  if (msg.is_echo || msg.is_self || msg.is_deleted) return null; // eco do que a conta enviou, teste de si mesma, mensagem apagada
  const att = msg.attachments?.[0];
  let kind: Inbound["kind"] = "texto";
  if (att?.type === "audio") kind = "audio";
  else if (att?.type === "image") kind = "imagem";
  else if (att || msg.is_unsupported) kind = "arquivo"; // vídeo, compartilhamento, reel, figurinha…: a equipe vê que chegou algo
  const text = (msg.text ?? "").slice(0, 4000);
  if (kind === "texto" && !text.trim()) return null;
  return {
    externalId: msg.mid, from: { id: who, name: null }, chatId: who, kind, text,
    ...(kind === "audio" && att?.payload?.url ? { media: { fileId: msg.mid, mime: "audio/mp4", ref: att.payload.url } } : {}),
  };
}

// Um aviso da Meta pode trazer várias mensagens de uma ou mais contas.
export function parseInstagram(body: unknown): IgBatch[] {
  const b = body as { object?: string; entry?: { id?: string; messaging?: IgMessaging[] }[] } | null;
  if (b?.object !== "instagram" || !Array.isArray(b.entry)) return [];
  const out: IgBatch[] = [];
  for (const entry of b.entry) {
    if (!entry.id) continue;
    const messages = (entry.messaging ?? []).map((m) => parseInstagramMessage(m, entry.id!)).filter((m): m is Inbound => !!m);
    if (messages.length) out.push({ accountId: entry.id, messages });
  }
  return out;
}

// Assinatura da Meta: HMAC-SHA256 do corpo original com o "App Secret" do app (X-Hub-Signature-256).
export function validInstagramSignature(raw: Uint8Array | string, header: string | null, appSecret: string) {
  const got = (header ?? "").replace(/^sha256=/, "");
  const want = createHmac("sha256", appSecret).update(raw).digest("hex");
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
// A página de webhooks da Meta manda assinar com o App Secret de "App settings > Basic" (o do app principal, o mesmo META_APP_SECRET do WhatsApp); o login do Instagram
// usa o "Instagram App Secret" (INSTAGRAM_APP_SECRET). A documentação não diz qual dos dois assina os avisos do Instagram, então o webhook aceita QUALQUER um dos dois
// configurados no servidor (quem forja precisaria conhecer um deles). Percorre todos, sem parar no primeiro.
export const instagramWebhookSecrets = (): string[] => [...new Set([process.env.INSTAGRAM_APP_SECRET, process.env.META_APP_SECRET].filter((v): v is string => !!v))];
export const validInstagramWebhookSignature = (raw: Uint8Array | string, header: string | null) =>
  instagramWebhookSecrets().map((secret) => validInstagramSignature(raw, header, secret)).some(Boolean);

// Senha de verificação do webhook (a Meta a manda uma vez, ao cadastrar). Derivada da chave de link: não precisa de outra variável.
const verifyTokenFor = (raw: string) => createHmac("sha256", raw).update("naya-instagram-webhook").digest("hex").slice(0, 32);
export function instagramVerifyToken() {
  const raw = linkSigningSecret();
  return raw ? verifyTokenFor(raw) : null;
}
export const instagramVerifyTokens = () => linkVerifySecrets().map(verifyTokenFor);

// Envio ----------------------------------------------------------------------------------------
// Parte o texto em pedaços de no máximo `maxBytes` bytes em UTF-8, preferindo quebrar em parágrafo, linha ou espaço.
export function splitBytes(text: string, maxBytes = INSTAGRAM_MAX_BYTES): string[] {
  const out: string[] = [];
  let rest = text.trim();
  const bytes = (s: string) => Buffer.byteLength(s, "utf8");
  while (bytes(rest) > maxBytes) {
    let end = Math.min(rest.length, maxBytes);
    while (end > 0 && bytes(rest.slice(0, end)) > maxBytes) end--;
    // não corta no meio de um emoji (par substituto)
    if (end > 0 && /[\uD800-\uDBFF]/.test(rest[end - 1])) end--;
    const slice = rest.slice(0, end);
    const cut = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("\n"), slice.lastIndexOf(" "));
    const at = cut > end * 0.5 ? cut : end;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

// Tag oficial para o atendente humano responder entre 24 h e 7 dias. ATENÇÃO: a documentação do Instagram Login (messaging-api) diz só "tag the response"
// e NÃO traz o JSON; este formato (messaging_type + tag) é o da Messenger Platform, que a Meta documenta para o Instagram Messaging com Login do Facebook.
// NÃO CONFIRMADO para o Instagram Login: validar no teste real (e o app precisa ter o recurso "Human Agent" aprovado). Se a Meta recusar, o envio falha
// de forma definitiva e a equipe vê o erro; nada é reenviado. É o único lugar que monta a tag.
export const HUMAN_AGENT_FIELDS = { messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" } as const;

async function post(auth: ChannelAuth, to: string, message: Record<string, unknown>, humanAgent = false) {
  // "me" = a conta dona do token: evita confundir o id do login com o id da conta.
  const r = await graph<{ message_id?: string }>(auth.token, "me/messages", { json: { recipient: { id: to }, message, ...(humanAgent ? HUMAN_AGENT_FIELDS : {}) } });
  return r.ok ? { ok: true as const, id: r.data.message_id ?? null } : r;
}

// Só baixa mídia dos servidores da Meta (a URL vem do webhook, que já foi assinado, mas a checagem de endereço evita pedir a servidores de terceiros).
const CDN_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net|fbsbx\.com)$/;

export const instagram: ChannelAdapter = {
  kind: "instagram",
  capabilities: { maxText: INSTAGRAM_MAX_BYTES, buttons: false, audio: false }, // áudio de saída exigiria hospedar o arquivo: a resposta vai em texto
  replyWindow: INSTAGRAM_WINDOW,
  parse: (body) => parseInstagram(body)[0]?.messages[0] ?? null,
  async send(auth, chatId, msg) {
    let first: string | null = null;
    if (!msg.text.trim() && !msg.imageUrl) return { ok: false, error: msg.audio ? "O Instagram não aceita áudio enviado pelo painel: escreva a resposta." : "Mensagem vazia" };
    const human = msg.humanAgent === true;
    if (msg.imageUrl) {
      const r = await post(auth, chatId, { attachment: { type: "image", payload: { url: msg.imageUrl } } }, human);
      if (!r.ok) return { ok: false, error: r.error, ...("reason" in r && r.reason ? { reason: r.reason } : {}) };
      first = r.id ?? "enviada"; // marca que a primeira parte já saiu, mesmo que a Meta não devolva o id
    }
    for (const part of msg.text ? splitBytes(msg.text) : []) {
      const r = await post(auth, chatId, { text: part }, human);
      // Falha no meio (imagem ou parte do texto já saiu): o cliente pode ter recebido o começo. "uncertain" = nunca reenviada sozinha, e o aviso diz isso.
      if (!r.ok) return first !== null
        ? { ok: false, error: `${r.error} (parte da mensagem já foi enviada: confira com o cliente antes de reenviar)`, reason: "uncertain" }
        : { ok: false, error: r.error, ...("reason" in r && r.reason ? { reason: r.reason } : {}) };
      first ??= r.id ?? "enviada";
    }
    return { ok: true, externalId: first === "enviada" ? null : first };
  },
  async typing(auth, chatId) {
    await graph(auth.token, "me/messages", { json: { recipient: { id: chatId }, sender_action: "typing_on" } }).catch(() => undefined);
  },
  async download(_auth, _fileId, media) {
    const url = typeof media?.ref === "string" ? media.ref : null;
    let host: string | null = null;
    try { const u = new URL(url ?? ""); host = u.protocol === "https:" ? u.hostname : null; } catch { /* url inválida */ }
    if (!url || !host || !CDN_HOST.test(host)) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (!res?.ok || Number(res.headers.get("content-length") ?? 0) > 10 * 1024 * 1024) return null; // até 10 MB
    const data = new Uint8Array(await res.arrayBuffer());
    return data.length > 10 * 1024 * 1024 ? null : { data, mime: (res.headers.get("content-type") ?? media?.mime ?? "audio/mp4").split(";")[0] };
  },
  async profilePhoto(auth, igsid) {
    const p = await graph<{ profile_pic?: string }>(auth.token, igsid, { query: { fields: "profile_pic" } });
    if (!p.ok || !p.data.profile_pic) return null;
    let host: string | null = null;
    try { const u = new URL(p.data.profile_pic); host = u.protocol === "https:" ? u.hostname : null; } catch { /* url inválida */ }
    if (!host || !CDN_HOST.test(host)) return null;
    const res = await fetch(p.data.profile_pic, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!res?.ok) return null;
    const data = new Uint8Array(await res.arrayBuffer());
    return data.length > 2 * 1024 * 1024 ? null : { data, mime: (res.headers.get("content-type") ?? "image/jpeg").split(";")[0] };
  },
};

// Conexão (login do Instagram) -----------------------------------------------------------------
export type InstagramConfig = { appId: string; appSecret: string; redirectUri: string };
export function instagramConfig(): InstagramConfig | null {
  const appId = process.env.INSTAGRAM_APP_ID, appSecret = process.env.INSTAGRAM_APP_SECRET, site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  return appId && appSecret && site ? { appId, appSecret, redirectUri: `${site}/api/instagram/callback` } : null;
}

export function instagramAuthorizeUrl(cfg: InstagramConfig, state: string) {
  const u = new URL("https://www.instagram.com/oauth/authorize");
  u.search = new URLSearchParams({
    client_id: cfg.appId, redirect_uri: cfg.redirectUri, response_type: "code", scope: INSTAGRAM_SCOPES.join(","), state, enable_fb_login: "0", force_reauth: "true",
  }).toString();
  return u.toString();
}

// A Meta devolve as permissões como texto separado por vírgula ou como lista (visto em produção): aceita os dois e ignora qualquer outra coisa.
export const scopeList = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []).filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean);

// Troca o código do login por um token de 60 dias. Os dois passos (código → token curto → token longo) acontecem só no servidor, porque levam a chave secreta do app.
export async function instagramExchangeCode(cfg: InstagramConfig, code: string): Promise<{ ok: true; token: string; expiresIn: number; scopes: string[] } | { ok: false; error: string }> {
  const form = new FormData();
  form.set("client_id", cfg.appId); form.set("client_secret", cfg.appSecret); form.set("grant_type", "authorization_code"); form.set("redirect_uri", cfg.redirectUri); form.set("code", code);
  const short = await fetch("https://api.instagram.com/oauth/access_token", { method: "POST", body: form, signal: AbortSignal.timeout(15000) }).catch(() => null);
  const sj = (await short?.json().catch(() => null)) as { access_token?: string; data?: { access_token?: string; permissions?: string | string[] }[]; permissions?: string | string[]; error_message?: string } | null;
  const first = sj?.data?.[0] ?? sj; // a Meta já respondeu nos dois formatos
  if (!short?.ok || !first?.access_token) return { ok: false, error: sj?.error_message ?? "A Meta recusou o código de login" };
  const scopes = scopeList(first.permissions);
  const long = await fetch(`${GRAPH.replace(/\/v[\d.]+$/, "")}/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: cfg.appSecret, access_token: first.access_token })}`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
  const lj = (await long?.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!long?.ok || !lj?.access_token) return { ok: false, error: "A Meta não entregou o token de longa duração" };
  return { ok: true, token: lj.access_token, expiresIn: lj.expires_in ?? 60 * 24 * 3600, scopes };
}

// Renova o token de 60 dias (a Meta exige que tenha mais de 24 h e ainda esteja válido).
export async function instagramRefreshToken(token: string): Promise<{ ok: true; token: string; expiresIn: number } | { ok: false; error: string }> {
  const r = await fetch(`${GRAPH.replace(/\/v[\d.]+$/, "")}/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: token })}`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
  const j = (await r?.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  return r?.ok && j?.access_token ? { ok: true, token: j.access_token, expiresIn: j.expires_in ?? 60 * 24 * 3600 } : { ok: false, error: "A Meta não renovou o token" };
}

export const instagramAccountInfo = (token: string) =>
  graph<{ user_id?: string; id?: string; username?: string; account_type?: string }>(token, "me", { query: { fields: "user_id,username,account_type" } });
// Liga o app da Naya à conta, para os avisos de mensagem chegarem no webhook; e desliga.
export const instagramSubscribe = (token: string) => graph<{ success?: boolean }>(token, "me/subscribed_apps", { method: "POST", query: { subscribed_fields: INSTAGRAM_WEBHOOK_FIELDS } });
export const instagramUnsubscribe = (token: string) => graph<{ success?: boolean }>(token, "me/subscribed_apps", { method: "DELETE" });
