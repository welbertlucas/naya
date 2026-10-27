import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeBrPhone } from "@/lib/phone";

// Gatilho por webhook (docs/DESENHO_GATILHO_WEBHOOK.md), fatia 1: regras PURAS (sem banco, sem relógio global, sem rede) de assinatura e validação do aviso. Nada daqui envia mensagem.
export const EVENT_TYPES = ["cobranca.falhou", "cobranca.paga", "checkout.abandonado", "aviso.personalizado"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
// Avisos que alimentam a lista de cobrança (docs/DESENHO_DISPARO_COBRANCA.md, parte 2a): a falha inclui o contato, o pagamento o tira.
export const CHARGE_EVENT_TYPES: readonly EventType[] = ["cobranca.falhou", "cobranca.paga"];
export const MAX_BODY = 64 * 1024; // bytes
export const MAX_SKEW_SECONDS = 300; // diferença máxima entre a hora do aviso e a do servidor (impede repetir um aviso antigo)
export const MAX_DATA_KEYS = 20;

// ---------- assinatura ----------
// O sistema do cliente assina `${data}.${corpo}` com a chave da integração (HMAC-SHA256, hexadecimal) e manda a assinatura e a data (segundos desde 1970) nos cabeçalhos.
export const signBody = (key: string, timestamp: string, rawBody: string) => createHmac("sha256", key).update(`${timestamp}.${rawBody}`).digest("hex");

export type SignatureResult = { ok: true } | { ok: false; reason: "sem_cabecalho" | "data_invalida" | "data_fora_da_janela" | "assinatura_invalida" };
export function verifySignature(key: string, header: string | null, timestamp: string | null, rawBody: string, nowSeconds: number): SignatureResult {
  if (!header || !timestamp) return { ok: false, reason: "sem_cabecalho" };
  const ts = Number(timestamp);
  if (!/^\d{9,11}$/.test(timestamp) || !Number.isFinite(ts)) return { ok: false, reason: "data_invalida" };
  if (Math.abs(nowSeconds - ts) > MAX_SKEW_SECONDS) return { ok: false, reason: "data_fora_da_janela" };
  const expected = Buffer.from(signBody(key, timestamp, rawBody), "hex");
  const given = /^[0-9a-f]{64}$/i.test(header.trim()) ? Buffer.from(header.trim(), "hex") : Buffer.alloc(0);
  // Comparação em tempo constante; tamanhos diferentes já são recusa.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "assinatura_invalida" };
  return { ok: true };
}

// ---------- o aviso ----------
export type ParsedEvent = {
  id: string; type: EventType;
  contact: { phone: string | null; name: string | null; email: string | null };
  data: Record<string, string | number | boolean>;
  link: { url: string; host: string } | null;
  test: boolean; // aviso de teste (botão da tela): registrado, mas sem procurar contato nem agir
};
export type ParseResult = { ok: true; event: ParsedEvent } | { ok: false; error: string };

const ID = /^[A-Za-z0-9._:-]{1,100}$/;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,200}\.[^\s@]{2,}$/;
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

export function parseEvent(raw: unknown): ParseResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "O corpo precisa ser um objeto JSON." };
  const b = raw as Record<string, unknown>;
  const id = typeof b.id === "string" ? b.id.trim() : "";
  if (!ID.test(id)) return { ok: false, error: "O campo \"id\" é obrigatório (até 100 caracteres: letras, números e . _ : -)." };
  const type = EVENT_TYPES.find((t) => t === b.tipo);
  if (!type) return { ok: false, error: `O campo "tipo" precisa ser um destes: ${EVENT_TYPES.join(", ")}.` };

  const c = b.contato && typeof b.contato === "object" && !Array.isArray(b.contato) ? (b.contato as Record<string, unknown>) : null;
  if (!c) return { ok: false, error: "O campo \"contato\" é obrigatório (com telefone ou e-mail)." };
  const phoneRaw = clip(c.telefone, 30);
  const phone = phoneRaw ? normalizeBrPhone(phoneRaw) : null;
  if (phoneRaw && !phone) return { ok: false, error: "O telefone do contato não é um número brasileiro válido (use o formato +5527999999999)." };
  const emailRaw = clip(c.email, 254);
  if (emailRaw && !EMAIL.test(emailRaw)) return { ok: false, error: "O e-mail do contato é inválido." };
  if (!phone && !emailRaw) return { ok: false, error: "O contato precisa de telefone ou e-mail." };

  const data: ParsedEvent["data"] = {};
  const d = b.dados;
  if (d !== undefined && d !== null) {
    if (typeof d !== "object" || Array.isArray(d)) return { ok: false, error: "O campo \"dados\" precisa ser um objeto simples." };
    const entries = Object.entries(d as Record<string, unknown>);
    if (entries.length > MAX_DATA_KEYS) return { ok: false, error: `O campo "dados" aceita até ${MAX_DATA_KEYS} itens.` };
    for (const [k, v] of entries) {
      if (!KEY.test(k)) return { ok: false, error: `O nome "${k.slice(0, 40)}" em "dados" é inválido (use letras minúsculas, números e _).` };
      if (typeof v === "string") data[k] = v.slice(0, 500);
      else if (typeof v === "number" && Number.isFinite(v)) data[k] = v;
      else if (typeof v === "boolean") data[k] = v;
      else return { ok: false, error: `O item "${k}" em "dados" precisa ser texto, número ou verdadeiro/falso (sem listas nem objetos).` };
    }
  }

  let link: ParsedEvent["link"] = null;
  if (typeof data.link === "string" && data.link) {
    try {
      const u = new URL(data.link);
      if (u.protocol !== "https:" || u.username || u.password) throw new Error("x");
      link = { url: u.toString(), host: u.hostname.toLowerCase() };
    } catch { return { ok: false, error: "O link de pagamento precisa ser um endereço https válido, sem usuário e senha." }; }
  }
  return { ok: true, event: { id, type, contact: { phone, name: clip(c.nome, 100) || null, email: emailRaw ? emailRaw.toLowerCase() : null }, data, link, test: b.teste === true } };
}

// O domínio do link está entre os cadastrados pela empresa? (o subdomínio de um domínio cadastrado vale). Sem lista cadastrada, nenhum link vale para envio.
export type LinkCheck = "sem_link" | "ok" | "sem_lista" | "fora_da_lista";
export function linkCheck(link: ParsedEvent["link"], allowed: string[]): LinkCheck {
  if (!link) return "sem_link";
  const list = allowed.map((x) => x.trim().toLowerCase().replace(/^\.+/, "")).filter(Boolean);
  if (!list.length) return "sem_lista";
  return list.some((dom) => link.host === dom || link.host.endsWith(`.${dom}`)) ? "ok" : "fora_da_lista";
}

export const phoneTail = (phone: string | null) => (phone ? phone.slice(-4) : null);

// Limite por minuto: recusa quando já há `perMinute` ou mais avisos na janela.
export const overLimit = (countLastMinute: number, perMinute: number) => countLastMinute >= perMinute;

// Chave nova: 32 bytes aleatórios em texto (base64url), prefixo para o dono reconhecer.
export const newKeyText = (bytes: Uint8Array) => `nya_${Buffer.from(bytes).toString("base64url")}`;
