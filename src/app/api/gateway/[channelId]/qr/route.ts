import { syncGatewayStatus } from "@/lib/gateway/connection";
import { authorizeGatewayChannel, gatewayReply, qrRateLimit } from "@/lib/gateway/channel-access";
import { getGatewayDriver } from "@/lib/gateway/registry";

// QR do WhatsApp pelo gateway (F44). O QR é uma senha de login: só passa pela memória e pela resposta, com no-store; nunca vai a banco, log nem erro.
// Antes de pedir QR, confere o estado (connectionState): já conectado não chama connect(). Quem só quer saber o estado usa /status.
// `count` (quando o gateway informa) cresce a cada QR novo: a tela compara com o último para saber se o QR mudou.
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const { channelId } = await ctx.params;
  const a = await authorizeGatewayChannel(channelId);
  if (!a.ok) return a.res;
  const driver = getGatewayDriver("evolution");

  // Todo estado sai por syncGatewayStatus (instância + canal juntos).
  const state = await driver.connectionState(a.creds);
  if (!state.ok) {
    await syncGatewayStatus(a.db, a.ref, "erro");
    return gatewayReply({ error: state.error }, 502);
  }
  if (state.data.state === "conectado") {
    await syncGatewayStatus(a.db, a.ref, "conectado");
    return gatewayReply({ status: "conectado" });
  }

  const wait = qrRateLimit(a.ref.channelId);
  if (wait > 0) return gatewayReply({ error: "Aguarde alguns segundos para pedir o QR de novo" }, 429, { "Retry-After": String(wait) });
  const r = await driver.connect(a.creds);
  if (!r.ok) {
    await syncGatewayStatus(a.db, a.ref, "erro");
    return gatewayReply({ error: r.error }, 502);
  }
  if (r.data.status === "connected") {
    await syncGatewayStatus(a.db, a.ref, "conectado");
    return gatewayReply({ status: "conectado" });
  }
  await syncGatewayStatus(a.db, a.ref, "aguardando_qr");
  return gatewayReply({ status: "aguardando_qr", qr: r.data.qr, ...(r.data.count !== undefined ? { count: r.data.count } : {}) });
}
