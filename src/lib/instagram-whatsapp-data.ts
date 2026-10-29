import "server-only";
import { loadGatewayPhone } from "@/lib/gateway/phone";
import { whatsappDigits, whatsappLink } from "@/lib/instagram-whatsapp";
import type { createAdminClient } from "@/lib/supabase/admin";

// Link do WhatsApp do negócio para mandar no Instagram (instagram-whatsapp.ts). Fonte: o canal de WhatsApp CONECTADO da empresa.
// Oficial: o número exibido fica em channels.name (gravado na conexão). Gateway (QR): o número não é gravado; é perguntado ao gateway na
// hora (gateway/phone.ts), com limite de tempo para nunca atrasar a resposta. Qualquer falha devolve null, e o Instagram segue como antes.
export async function loadCompanyWhatsappLink(db: ReturnType<typeof createAdminClient>, clientId: string): Promise<string | null> {
  try {
    const { data } = await db.from("channels").select("id, kind, name").eq("client_id", clientId).eq("status", "conectado").eq("active", true)
      .in("kind", ["whatsapp", "whatsapp_gateway"]).order("created_at");
    const rows = (data ?? []) as { id: string; kind: string; name: string | null }[];
    const official = rows.find((c) => c.kind === "whatsapp");
    const fromName = official ? whatsappDigits(official.name) : null;
    if (fromName) return whatsappLink(fromName);
    const gateway = rows.find((c) => c.kind === "whatsapp_gateway");
    if (!gateway) return null;
    const phone = await Promise.race([loadGatewayPhone(db, { clientId, channelId: gateway.id }), new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
    const digits = whatsappDigits(phone);
    return digits ? whatsappLink(digits) : null;
  } catch {
    return null;
  }
}
