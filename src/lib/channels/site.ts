// Adaptador do chat do site. O visitante tem um código aleatório guardado no navegador (sem login);
// a janela do chat busca as respostas no servidor a cada poucos segundos, então "enviar" só confirma:
// a resposta já fica gravada pelo núcleo e aparece na próxima busca.
import type { ChannelAdapter, Inbound } from "@/lib/channels/adapter";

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
