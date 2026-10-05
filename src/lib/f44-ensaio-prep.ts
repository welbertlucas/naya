// F44 (ensaio): monta a linha do canal de ensaio e a credencial (JSON) que vai CIFRADA para a tabela secrets.
// Puro: quem grava no banco é scripts/f44-ensaio-preparar.mjs. Nunca devolve o token em mensagem de erro.
import { isEnsaioChannel, type EnsaioConfig } from "@/lib/f44-ensaio";
import { parseGatewayCreds } from "@/lib/channels/whatsapp-gateway";

export type EnsaioPrepInput = { clientId: string; baseUrl: string; instance: string; token: string };
export type EnsaioPrep =
  | { ok: true; channel: { client_id: string; kind: "whatsapp_gateway"; name: string; external_id: string; status: "conectado"; active: true; settings: { f44_ensaio: true; f44_instance: string } }; credentialJson: string }
  | { ok: false; error: string };

export function buildEnsaioChannel(input: EnsaioPrepInput, cfg: EnsaioConfig): EnsaioPrep {
  if (input.clientId.trim().toLowerCase() !== cfg.clientId) return { ok: false, error: "A empresa informada não é a empresa de teste (F44_ENSAIO_CLIENT_ID)." };
  const creds = parseGatewayCreds(JSON.stringify({ baseUrl: input.baseUrl, instance: input.instance, token: input.token }));
  if (!creds) return { ok: false, error: "Endereço, nome da instância ou token do gateway inválidos." };
  const channel = {
    client_id: cfg.clientId, kind: "whatsapp_gateway" as const, name: "WhatsApp pelo celular (ensaio)", external_id: `ensaio-${creds.instance}`,
    status: "conectado" as const, active: true as const, settings: { f44_ensaio: true as const, f44_instance: creds.instance },
  };
  if (!isEnsaioChannel(channel, cfg)) return { ok: false, error: "Canal de ensaio inconsistente." };
  return { ok: true, channel, credentialJson: JSON.stringify(creds) };
}
