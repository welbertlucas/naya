import { type GatewayStatus, statusFromConfirmed, syncGatewayStatus } from "@/lib/gateway/connection";
import { authorizeGatewayChannel } from "@/lib/gateway/channel-access";
import { getGatewayDriver } from "@/lib/gateway/registry";

// "Desconectar WhatsApp" (F44): logout da instância NO GATEWAY (o banco não é o ponto de partida). Só servidor.
// Tudo é resolvido pelo channelId com as MESMAS checagens de /qr e /status (sessão, RLS, permissão configuracoes ou *, instância e credencial do canal): nada de
// client_id, instance_name, token ou URL vindo do navegador. Não apaga canal, gateway_instances nem credencial, e não remove a instância do gateway: reconectar é pedir o QR de novo.
// Depois do logout o gateway emite connection.update (webhook -> syncGatewayStatus). Aqui só se confere o estado e, se já estiver desconectado, grava pelo MESMO caminho
// (idempotente com o webhook); senão fica para o webhook e para o /status.
export type DisconnectFailure = "nao_autenticado" | "sem_permissao" | "nao_encontrado" | "canal_de_ensaio" | "credencial_indisponivel" | "gateway_indisponivel" | "falha";
export type DisconnectResult =
  | { ok: true; channelId: string; status: GatewayStatus; confirmed: boolean }
  | { ok: false; code: DisconnectFailure; message: string };

const MESSAGE: Record<DisconnectFailure, string> = {
  nao_autenticado: "Entre na sua conta para desconectar o WhatsApp.",
  sem_permissao: "Você não tem permissão para desconectar o WhatsApp desta empresa.",
  nao_encontrado: "Conexão do WhatsApp não encontrada.",
  canal_de_ensaio: "Este canal é de ensaio e não pode ser desconectado por aqui.",
  // O sistema não consegue falar com o gateway sem a credencial, então NÃO sabe se o WhatsApp continua pareado: não diz "desconectado" nem finge sucesso.
  credencial_indisponivel: "A Naya não consegue ler a credencial desta conexão, então não dá para desconectar o WhatsApp por aqui, e o aparelho pode continuar conectado. Fale com a equipe Naya para refazer a conexão.",
  gateway_indisponivel: "Não foi possível falar com o serviço de conexão do WhatsApp agora. Tente de novo em instantes.",
  falha: "Não foi possível desconectar o WhatsApp. Tente de novo; se continuar, fale com a equipe Naya.",
};
const no = (code: DisconnectFailure): DisconnectResult => ({ ok: false, code, message: MESSAGE[code] });

export async function disconnectGateway(channelId: string): Promise<DisconnectResult> {
  const a = await authorizeGatewayChannel(String(channelId ?? "").slice(0, 64));
  if (!a.ok) return no(a.res.status === 401 ? "nao_autenticado" : a.res.status === 403 ? "sem_permissao" : a.res.status === 404 ? "nao_encontrado" : a.res.status === 409 ? "credencial_indisponivel" : "falha");
  if (a.ensaio) return no("canal_de_ensaio");

  const driver = getGatewayDriver("evolution");
  const out = await driver.logout(a.creds);
  if (!out.ok) return no("gateway_indisponivel");
  // F47 (fatia 2): desconexão pedida aqui é de propósito, então não gera o e-mail de "WhatsApp desconectado". Marca como já avisada; volta a valer quando reconectar.
  await a.db.from("gateway_instances").update({ down_alert_at: new Date().toISOString() }).eq("client_id", a.ref.clientId).eq("channel_id", a.ref.channelId).then(() => null, () => null);

  const state = await driver.connectionState(a.creds);
  const next = state.ok ? statusFromConfirmed(state.data.state) : null;
  if (next === "desconectado") {
    try { await syncGatewayStatus(a.db, a.ref, next); } catch { return no("falha"); }
    return { ok: true, channelId: a.ref.channelId, status: "desconectado", confirmed: true };
  }
  // Ainda não confirmou (o gateway demora um instante para fechar): o connection.update e o /status concluem.
  return { ok: true, channelId: a.ref.channelId, status: a.status as GatewayStatus, confirmed: false };
}
