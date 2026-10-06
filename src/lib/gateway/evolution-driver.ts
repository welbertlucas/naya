// Driver da Evolution API (F44): único lugar que conhece as rotas e o formato de resposta dela para criar instância, pegar o QR e ler o estado.
// O QR é segredo: vive só na memória da requisição, nunca entra em log, erro, banco nem analytics. Erros trazem só um motivo curto ou o código HTTP
// (nunca URL, chave, token nem corpo da resposta).
export type GatewayAccess = { baseUrl: string; instance: string; token: string }; // token da INSTÂNCIA
export type GatewayAdmin = { baseUrl: string; adminKey: string; instance: string; token: string }; // adminKey: só em script/servidor, só para criar
export type ConnectionState = "conectado" | "conectando" | "desconectado";
export type DriverResult<T> = { ok: true; data: T } | { ok: false; error: string };
type Fetch = typeof fetch;

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_BODY = 1_000_000;
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

async function request(f: Fetch, method: "GET" | "POST", url: string, key: string, body?: unknown): Promise<DriverResult<Record<string, unknown>>> {
  const res = await f(url, {
    method, headers: { apikey: key, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000), cache: "no-store",
  }).catch(() => null);
  if (!res) return { ok: false, error: "O gateway do WhatsApp não respondeu" };
  if (!res.ok) { await res.body?.cancel().catch(() => undefined); return { ok: false, error: `Gateway do WhatsApp: HTTP ${res.status}` }; }
  const text = await res.text().catch(() => "");
  if (text.length > MAX_BODY) return { ok: false, error: "Resposta do gateway do WhatsApp grande demais" };
  try { return { ok: true, data: obj(JSON.parse(text)) ?? {} }; } catch { return { ok: false, error: "Resposta inválida do gateway do WhatsApp" }; }
}

const base = (u: string) => u.replace(/\/+$/, "");
const validAccess = (a: GatewayAccess) => /^https?:\/\//.test(a.baseUrl) && NAME.test(a.instance) && a.token.length >= 16;

// Cria a instância (sem QR na resposta: o QR é pedido à parte, por connect) com o token da instância escolhido pela Naya.
export async function createInstance(a: GatewayAdmin, f: Fetch = fetch): Promise<DriverResult<{ instance: string }>> {
  if (!/^https?:\/\//.test(a.baseUrl) || !NAME.test(a.instance) || a.token.length < 16 || !a.adminKey) return { ok: false, error: "Dados da instância inválidos" };
  const r = await request(f, "POST", `${base(a.baseUrl)}/instance/create`, a.adminKey, { instanceName: a.instance, token: a.token, qrcode: false, integration: "WHATSAPP-BAILEYS" });
  return r.ok ? { ok: true, data: { instance: a.instance } } : r;
}

// Estado da conexão: "open" = conectado, "connecting" = aguardando pareamento ou reconectando, o resto = desconectado.
export async function connectionState(a: GatewayAccess, f: Fetch = fetch): Promise<DriverResult<{ state: ConnectionState }>> {
  if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
  const r = await request(f, "GET", `${base(a.baseUrl)}/instance/connectionState/${a.instance}`, a.token);
  if (!r.ok) return r;
  const raw = String(obj(r.data.instance)?.state ?? r.data.state ?? "");
  return { ok: true, data: { state: raw === "open" ? "conectado" : raw === "connecting" ? "conectando" : "desconectado" } };
}

// Pede um QR novo. Devolve a imagem como data URL (png) só em memória; se já estiver conectada, avisa em vez de gerar.
export async function connect(a: GatewayAccess, f: Fetch = fetch): Promise<DriverResult<{ qr: string } | { alreadyConnected: true }>> {
  if (!validAccess(a)) return { ok: false, error: "Credencial do gateway inválida" };
  const r = await request(f, "GET", `${base(a.baseUrl)}/instance/connect/${a.instance}`, a.token);
  if (!r.ok) return r;
  const b64 = typeof r.data.base64 === "string" ? r.data.base64.replace(/^data:image\/png;base64,/, "") : "";
  if (/^[A-Za-z0-9+/=]{20,}$/.test(b64)) return { ok: true, data: { qr: `data:image/png;base64,${b64}` } };
  if (obj(r.data.instance)?.state === "open") return { ok: true, data: { alreadyConnected: true } };
  return { ok: false, error: "O gateway ainda não gerou o QR. Tente de novo em instantes" };
}
