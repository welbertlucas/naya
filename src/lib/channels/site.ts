// Adaptador do chat do site. O visitante tem um código aleatório guardado no navegador (sem login);
// a janela do chat busca as respostas no servidor a cada poucos segundos, então "enviar" só confirma:
// a resposta já fica gravada pelo núcleo e aparece na próxima busca.
import type { ChannelAdapter, Inbound } from "@/lib/channels/adapter";
import { normalizeBrPhone } from "@/lib/phone";

export const VISITOR = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function parseSite(body: unknown): Inbound | null {
  const b = body as { visitor?: unknown; text?: unknown; id?: unknown; name?: unknown } | null;
  const visitor = String(b?.visitor ?? "");
  const text = String(b?.text ?? "").trim().slice(0, 1000);
  const id = String(b?.id ?? "");
  if (!VISITOR.test(visitor) || !text || !VISITOR.test(id)) return null;
  const name = String(b?.name ?? "").trim().slice(0, 60) || null;
  return { externalId: `${visitor}:${id}`, from: { id: visitor, name: name ?? "Visitante do site" }, chatId: visitor, kind: "texto", text };
}

export const site: ChannelAdapter = {
  kind: "site",
  capabilities: { maxText: 4000, buttons: true, audio: false },
  parse: parseSite,
  async send() { return { ok: true, externalId: null }; },
  async typing() {},
};

// Formulário antes do chat (quando a empresa liga): nome, WhatsApp e e-mail obrigatórios + permissão de contato (LGPD).
export type SiteLead = { visitor: string; name: string; phone: string; email: string };
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
export function parseLead(body: unknown): { ok: true; lead: SiteLead } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const visitor = String(b.visitor ?? "");
  const name = String(b.name ?? "").replace(/\s+/g, " ").trim();
  const phone = normalizeBrPhone(String(b.phone ?? ""));
  const email = String(b.email ?? "").trim().toLowerCase();
  if (!VISITOR.test(visitor)) return { ok: false, error: "Recarregue a página e tente de novo." };
  if (name.length < 2 || name.length > 80 || !/\p{L}/u.test(name)) return { ok: false, error: "Escreva o seu nome." };
  if (!phone) return { ok: false, error: "Confira o WhatsApp, com DDD (ex.: 11 98765-4321)." };
  if (!EMAIL.test(email)) return { ok: false, error: "Confira o e-mail." };
  if (b.consent !== true) return { ok: false, error: "Marque a permissão para a empresa falar com você." };
  return { ok: true, lead: { visitor, name, phone, email } };
}
