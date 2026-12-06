import { syncGatewayStatus } from "@/lib/gateway/connection";
import { authorizeGatewayChannel, gatewayReply, normalizePhone, pairingRateLimit } from "@/lib/gateway/channel-access";
import { getGatewayDriver } from "@/lib/gateway/registry";

// Código de pareamento do WhatsApp pelo gateway (F44): conectar digitando um código no WhatsApp do número, sem ler QR (para quem está longe do computador
// ou tem o número no mesmo celular). O código é uma senha de login como o QR: só passa pela memória e pela resposta, com no-store; nunca vai a banco, log nem erro.
// Corpo: { phone } começa um pareamento (o número só passa pela memória, até o gateway); sem phone, só lê o código atual de um pareamento em andamento
// (o gateway troca o código a cada renovação, então a tela pede o atual de tempos em tempos). Mesmas checagens de /qr: sessão, empresa, permissão.
export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const { channelId } = await ctx.params;
  const a = await authorizeGatewayChannel(channelId);
  if (!a.ok) return a.res;
  const body = (await request.json().catch(() => null)) as { phone?: unknown } | null;
  const starting = body !== null && typeof body === "object" && "phone" in body;
  const phone = starting ? normalizePhone(body.phone) : null;
  if (starting && !phone) return gatewayReply({ error: "Digite o número do WhatsApp com DDD, por exemplo (61) 99999-9999" }, 400);

  // Começar um pareamento: no máximo 1 a cada 60 s por canal (o WhatsApp bloqueia por um tempo quem tenta parear muitas vezes seguidas). Ler o atual: 1 a cada 3 s.
  const wait = pairingRateLimit(a.ref.channelId, starting);
  if (wait > 0) return gatewayReply({ error: starting ? "Aguarde um minuto para pedir outro código" : "Aguarde alguns segundos" }, 429, { "Retry-After": String(wait) });

  const r = await getGatewayDriver("evolution").pairingCode(a.creds, phone);
  if (!r.ok) {
    if (!starting) return gatewayReply({ status: "sem_codigo" }); // nada em andamento (ou ainda sem código): a tela decide, sem marcar erro
    await syncGatewayStatus(a.db, a.ref, "erro");
    return gatewayReply({ error: "Não foi possível gerar o código agora. Tente de novo em instantes." }, 502);
  }
  if (r.data.status === "connected") {
    await syncGatewayStatus(a.db, a.ref, "conectado");
    return gatewayReply({ status: "conectado" });
  }
  if (starting) await syncGatewayStatus(a.db, a.ref, "aguardando_qr");
  return gatewayReply({ status: "aguardando_codigo", code: r.data.code });
}
