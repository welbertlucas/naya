import { statusFromConfirmed, syncGatewayStatus } from "@/lib/gateway/connection";
import { authorizeGatewayChannel, gatewayReply } from "@/lib/gateway/channel-access";
import { getGatewayDriver } from "@/lib/gateway/registry";

// Estado da conexão do WhatsApp pelo gateway (F44). SÓ consulta (connectionState) e grava o estado CONFIRMADO por syncGatewayStatus.
// NUNCA chama connect(): não gera nem renova QR e não inicia conexão. Autenticação, RLS e permissão: as mesmas da rota do QR (channel-access).
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const { channelId } = await ctx.params;
  const a = await authorizeGatewayChannel(channelId);
  if (!a.ok) return a.res;

  const r = await getGatewayDriver("evolution").connectionState(a.creds);
  if (!r.ok) {
    await syncGatewayStatus(a.db, a.ref, "erro");
    return gatewayReply({ error: r.error }, 502);
  }
  const next = statusFromConfirmed(r.data.state);
  if (next) {
    await syncGatewayStatus(a.db, a.ref, next);
    return gatewayReply({ status: next });
  }
  // conectando: aguardando o pareamento (ou reconectando); desconhecido: estado que não conhecemos. Nenhum dos dois altera o banco.
  return gatewayReply({ status: r.data.state === "conectando" ? "aguardando_qr" : a.status });
}
