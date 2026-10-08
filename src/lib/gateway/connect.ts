import { gatewayProvisionConfig, provisionGatewayChannel } from "@/lib/gateway/provision";
import type { GatewayStatus } from "@/lib/gateway/connection";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// "Conectar WhatsApp" (F44): porta de entrada do usuário para o provisionamento. Só servidor.
// A empresa vem EXCLUSIVAMENTE da sessão: o slug da tela só aponta a empresa, e quem confirma que o usuário a enxerga e pode configurá-la é o banco (RLS + my_perms).
// Nunca recebe client_id. O retorno é seguro para o navegador: sem credencial, segredo, chave do gateway, endereço do gateway nem QR; e as mensagens de erro
// são fixas (nada que o gateway respondeu passa para cá).
export type ConnectFailure = "nao_autenticado" | "sem_permissao" | "configuracao_ausente" | "gateway_indisponivel" | "falha";
export type ConnectResult =
  | { ok: true; channelId: string; instanceName: string; status: GatewayStatus; instanceCreated: boolean; webhookConfigured: true }
  | { ok: false; code: ConnectFailure; message: string };

const MESSAGE: Record<ConnectFailure, string> = {
  nao_autenticado: "Entre na sua conta para conectar o WhatsApp.",
  sem_permissao: "Você não tem permissão para conectar o WhatsApp desta empresa.",
  configuracao_ausente: "A conexão do WhatsApp pelo celular ainda não está disponível neste ambiente. Fale com a equipe Naya.",
  gateway_indisponivel: "Não foi possível falar com o serviço de conexão do WhatsApp agora. Tente de novo em instantes.",
  falha: "Não foi possível preparar a conexão do WhatsApp. Tente de novo; se continuar, fale com a equipe Naya.",
};
const no = (code: ConnectFailure): ConnectResult => ({ ok: false, code, message: MESSAGE[code] });

export async function connectGatewayForSession(slug: string): Promise<ConnectResult> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return no("nao_autenticado");

  // Pela sessão: empresa que o usuário não enxerga (ou que não existe) responde igual a "sem permissão" e não revela nada.
  const { data: client } = await supabase.from("clients").select("id").eq("slug", String(slug ?? "").slice(0, 200)).maybeSingle();
  if (!client) return no("sem_permissao");
  const { data: perms } = await supabase.rpc("my_perms", { target: client.id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) return no("sem_permissao");

  const cfg = gatewayProvisionConfig();
  if (!cfg.ok) return no("configuracao_ausente");

  const admin = createAdminClient();
  const r = await provisionGatewayChannel(admin, { clientId: client.id, config: cfg.config });
  if (!r.ok) return no(r.step === "gateway" || r.step === "webhook" ? "gateway_indisponivel" : "falha");

  const { data: inst } = await admin.from("gateway_instances").select("status").eq("client_id", client.id).eq("channel_id", r.channelId).maybeSingle();
  return { ok: true, channelId: r.channelId, instanceName: r.instanceName, status: (inst?.status as GatewayStatus | undefined) ?? "desconectado", instanceCreated: r.instanceCreated, webhookConfigured: true };
}
