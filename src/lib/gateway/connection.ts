import { type ConnectionState, type GatewayDriver, parseGatewayCreds } from "@/lib/gateway/driver";
import { decrypt, encrypt } from "@/lib/secrets";
import type { createAdminClient } from "@/lib/supabase/admin";

// Estado de conexão do gateway (F44). gateway_instances.status é a fonte da verdade; channels.status é o espelho que o envio consulta (deliverToChannel).
// ÚNICO lugar que grava os dois: rota do QR e webhook passam por aqui, para os estados não divergirem de novo.
// Tudo filtrado por client_id + id/channel_id; nada do payload do gateway decide empresa, canal ou valor gravado.
export type GatewayStatus = "desconectado" | "aguardando_qr" | "conectado" | "erro";
type Db = ReturnType<typeof createAdminClient>;
export type GatewayRef = { clientId: string; channelId: string };

// Espelho: só "conectado" libera o envio. aguardando_qr não é um valor de channels.status.
export const channelMirror = (s: GatewayStatus): "conectado" | "desconectado" | "erro" => (s === "conectado" ? "conectado" : s === "erro" ? "erro" : "desconectado");

// Estado CONFIRMADO pelo gateway -> status a gravar. conectando e desconhecido: null = não altera. "erro" nunca sai daqui.
export const statusFromConfirmed = (s: ConnectionState): GatewayStatus | null => (s === "conectado" ? "conectado" : s === "desconectado" ? "desconectado" : null);

export async function syncGatewayStatus(db: Db, ref: GatewayRef, status: GatewayStatus): Promise<void> {
  const { data: cur } = await db.from("gateway_instances").select("id, status").eq("client_id", ref.clientId).eq("channel_id", ref.channelId).maybeSingle();
  if (!cur) throw new Error("instância do gateway não encontrada");
  // connected_at só na passagem para conectado: repetir "conectado" não mexe nele.
  if (cur.status !== status) {
    const patch = status === "conectado" ? { status, connected_at: new Date().toISOString() } : { status };
    const { error } = await db.from("gateway_instances").update(patch).eq("id", cur.id).eq("client_id", ref.clientId).eq("channel_id", ref.channelId);
    if (error) throw new Error(`erro ao gravar estado da instância: ${error.code ?? "desconhecido"}`);
  }
  // O espelho é regravado sempre que diferir (mesmo com a instância igual): é o que corrige uma divergência antiga.
  const { error } = await db.from("channels").update({ status: channelMirror(status) }).eq("id", ref.channelId).eq("client_id", ref.clientId).neq("status", channelMirror(status));
  if (error) throw new Error(`erro ao gravar estado do canal: ${error.code ?? "desconhecido"}`);
}

export type ReconcileOutcome = "corrigido" | "igual" | "mudou no meio";

// F47, conferência periódica: grava o estado CONFIRMADO só se a instância ainda está no estado que a rodada LEU (troca condicional, no próprio update). Se um webhook
// (ou outra rodada) gravou nesse meio-tempo, a resposta da consulta já é antiga: não grava e devolve "mudou no meio" (a próxima rodada confere de novo). O espelho
// (channels.status) sai sempre do estado ATUAL da instância, que é a fonte da verdade, e só é regravado quando difere.
// aguardando_qr -> desconectado não é divergência: os dois valem "não conectado" (mesmo espelho) e a troca atrapalharia quem está lendo o QR.
export async function reconcileGatewayStatus(db: Db, ref: GatewayRef, seen: GatewayStatus, confirmed: GatewayStatus): Promise<ReconcileOutcome> {
  let changed = false;
  if (seen !== confirmed && !(seen === "aguardando_qr" && confirmed === "desconectado")) {
    const patch = confirmed === "conectado" ? { status: confirmed, connected_at: new Date().toISOString() } : { status: confirmed };
    const { data, error } = await db.from("gateway_instances").update(patch).eq("client_id", ref.clientId).eq("channel_id", ref.channelId).eq("status", seen).select("id");
    if (error) throw new Error(`erro ao gravar estado da instância: ${error.code ?? "desconhecido"}`);
    if (!data?.length) return "mudou no meio";
    changed = true;
  }
  const { data: cur } = await db.from("gateway_instances").select("status").eq("client_id", ref.clientId).eq("channel_id", ref.channelId).maybeSingle();
  if (!cur) throw new Error("instância do gateway não encontrada");
  const mirror = channelMirror(cur.status as GatewayStatus);
  const { data: fixed, error } = await db.from("channels").update({ status: mirror }).eq("id", ref.channelId).eq("client_id", ref.clientId).neq("status", mirror).select("id");
  if (error) throw new Error(`erro ao gravar estado do canal: ${error.code ?? "desconhecido"}`);
  return changed || !!fixed?.length ? "corrigido" : "igual";
}

// Credencial da instância (secrets, "bot_token"), só do canal informado. "ausente" = não há registro utilizável; "ilegivel" = há registro, mas a chave atual não o abre
// (ex.: cifrado antes de uma troca da NAYA_SECRET) ou o conteúdo não é uma credencial. Nunca devolve nem registra o valor.
export type GatewayCredState = { status: "ok"; creds: NonNullable<ReturnType<typeof parseGatewayCreds>> } | { status: "ausente" } | { status: "ilegivel" };
export async function gatewayCredentialState(db: Db, ref: GatewayRef): Promise<GatewayCredState> {
  const { data } = await db.from("secrets").select("value_enc").eq("client_id", ref.clientId).eq("owner_kind", "channel").eq("owner_id", ref.channelId).eq("name", "bot_token").maybeSingle();
  if (!data) return { status: "ausente" };
  try {
    const plain = decrypt(data.value_enc);
    const creds = plain === null ? null : parseGatewayCreds(plain);
    return creds ? { status: "ok", creds } : { status: "ilegivel" };
  } catch { return { status: "ilegivel" }; } // não abre com a chave atual (ou falha ao abrir): não há credencial utilizável; o motivo nunca é repassado
}
// F47: o endereço do gateway (baseUrl) fica DENTRO da credencial cifrada, copiado de GATEWAY_BASE_URL quando o canal foi provisionado. Quando a variável muda, a credencial já gravada
// continuava com o endereço antigo (e o canal "conectado" nunca mais respondia). Esta função troca SÓ o baseUrl: token, nome da instância e qualquer outro campo do JSON ficam como estão,
// e o webhook_secret (outro registro) nem é lido. Não cria credencial, não repara a ilegível, não toca no gateway (sem createInstance, setWebhook, logout nem QR) e não mexe em estado.
// Troca condicional: só grava se o registro ainda é exatamente o que foi lido (um provisionamento ou "Refazer conexão" gravado no meio não é sobrescrito). Nada devolvido, logado ou lançado traz o valor.
export type BaseUrlOutcome = "atualizada" | "igual" | "mudou no meio" | "ausente" | "ilegivel" | "divergente";
export async function syncGatewayBaseUrl(db: Db, ref: GatewayRef, instanceName: string, baseUrl: string): Promise<BaseUrlOutcome> {
  const { data } = await db.from("secrets").select("value_enc").eq("client_id", ref.clientId).eq("owner_kind", "channel").eq("owner_id", ref.channelId).eq("name", "bot_token").maybeSingle();
  if (!data) return "ausente";
  let plain: string | null;
  try { plain = decrypt(data.value_enc); } catch { return "ilegivel"; }
  const creds = plain === null ? null : parseGatewayCreds(plain);
  if (!plain || !creds) return "ilegivel";
  if (creds.instance !== instanceName) return "divergente";
  if (creds.baseUrl === baseUrl) return "igual";
  const raw = JSON.parse(plain) as Record<string, unknown>; // parseGatewayCreds já provou que é um objeto JSON válido
  const { data: hit, error } = await db.from("secrets").update({ value_enc: encrypt(JSON.stringify({ ...raw, baseUrl })), updated_at: new Date().toISOString() })
    .eq("client_id", ref.clientId).eq("owner_kind", "channel").eq("owner_id", ref.channelId).eq("name", "bot_token").eq("value_enc", data.value_enc).select("id");
  if (error) throw new Error(`erro ao gravar endereço do gateway: ${error.code ?? "desconhecido"}`);
  return hit?.length ? "atualizada" : "mudou no meio";
}
export async function loadGatewayCreds(db: Db, ref: GatewayRef) {
  const s = await gatewayCredentialState(db, ref);
  return s.status === "ok" ? s.creds : null;
}

export type ConnectionOutcome = "aplicado" | "inalterado" | "sem confirmacao";

// connection.update é só um SINAL: consulta o estado atual no gateway e grava o CONFIRMADO. Falha na consulta (ou credencial de outra instância): não altera nada.
// Sinal "conectando" ou desconhecido: nem consulta. Erros só com motivo curto (o do driver não traz URL, chave nem corpo).
export async function handleConnectionSignal(db: Db, driver: GatewayDriver, ref: GatewayRef, instanceName: string, signal: ConnectionState): Promise<ConnectionOutcome> {
  if (signal !== "conectado" && signal !== "desconectado") return "inalterado";
  const creds = await loadGatewayCreds(db, ref);
  if (!creds || creds.instance !== instanceName) { console.error("gateway: connection.update sem credencial válida", ref.channelId); return "sem confirmacao"; }
  const r = await driver.connectionState(creds);
  if (!r.ok) { console.error("gateway: falha ao confirmar conexão", ref.channelId, r.error); return "sem confirmacao"; }
  const next = statusFromConfirmed(r.data.state);
  if (!next) return "inalterado";
  await syncGatewayStatus(db, ref, next);
  return "aplicado";
}
