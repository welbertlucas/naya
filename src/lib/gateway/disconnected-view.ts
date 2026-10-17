import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// F47: quantos canais de WhatsApp por QR Code (gateway) da empresa estão ativos e NÃO conectados, para o aviso na Central de avisos.
// Lê o espelho channels.status (o mesmo que o envio consulta). Sempre filtrado por client_id, que vem do servidor. Nunca lança: erro de leitura = sem aviso.
export async function countGatewayNotConnected(clientId: string): Promise<number> {
  try {
    const { count, error } = await createAdminClient().from("channels").select("id", { count: "exact", head: true })
      .eq("client_id", clientId).eq("kind", "whatsapp_gateway").eq("active", true).neq("status", "conectado");
    return error ? 0 : (count ?? 0);
  } catch { return 0; }
}
