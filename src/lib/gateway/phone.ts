import { loadGatewayCreds } from "@/lib/gateway/connection";
import { getGatewayDriver } from "@/lib/gateway/registry";
import type { createAdminClient } from "@/lib/supabase/admin";

// Número do WhatsApp conectado pelo gateway (F44). Fonte única: o que o PRÓPRIO gateway informa (driver.connectionInfo). Consulta sob demanda, sem gravar no banco
// (gateway_instances não tem coluna de número) e sem inventar: qualquer falha ou ausência devolve null e a tela simplesmente não mostra o número.
// Quem chama já provou o acesso (a linha de gateway_instances veio pela sessão do usuário, com a RLS da permissão configuracoes); aqui só se filtra por empresa + canal.
export function formatGatewayPhone(digits: string | null | undefined): string | null {
  if (!digits || !/^\d{8,15}$/.test(digits)) return null;
  const br = /^55(\d{2})(9?\d{4})(\d{4})$/.exec(digits);
  return br ? `+55 ${br[1]} ${br[2]}-${br[3]}` : `+${digits}`;
}

export async function loadGatewayPhone(db: ReturnType<typeof createAdminClient>, ref: { clientId: string; channelId: string }): Promise<string | null> {
  try {
    const creds = await loadGatewayCreds(db, ref);
    if (!creds) return null;
    const r = await getGatewayDriver("evolution").connectionInfo(creds);
    return r.ok ? formatGatewayPhone(r.data.phone) : null;
  } catch { return null; }
}
