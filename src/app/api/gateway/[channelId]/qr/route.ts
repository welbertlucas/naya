import { parseGatewayCreds } from "@/lib/gateway/driver";
import { getGatewayDriver } from "@/lib/gateway/registry";
import { decrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// QR do WhatsApp pelo gateway (F44). O QR é uma senha de login: só passa pela memória e pela resposta, com no-store; nunca vai a banco, log nem erro.
// O client_id vem SÓ do canal encontrado pela sessão do usuário (RLS), nunca da URL, do corpo nem do cabeçalho. A credencial do gateway nunca sai do servidor.
export const dynamic = "force-dynamic";

const reply = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" } });

export async function GET(_request: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const { channelId } = await ctx.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(channelId)) return reply({ error: "Canal não encontrado" }, 404);

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return reply({ error: "Entre na sua conta" }, 401);

  // Pela sessão: se o canal não for de uma empresa do usuário, a regra de acesso do banco devolve nada.
  const { data: channel } = await supabase.from("channels").select("id, client_id, kind").eq("id", channelId).maybeSingle();
  if (!channel || channel.kind !== "whatsapp_gateway") return reply({ error: "Canal não encontrado" }, 404);
  const { data: perms } = await supabase.rpc("my_perms", { target: channel.client_id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) return reply({ error: "Sem permissão" }, 403);

  const admin = createAdminClient();
  const { data: inst } = await admin.from("gateway_instances").select("id, status").eq("client_id", channel.client_id).eq("channel_id", channel.id).maybeSingle();
  if (!inst) return reply({ error: "Este canal ainda não tem instância" }, 404);
  const { data: secret } = await admin.from("secrets").select("value_enc").eq("client_id", channel.client_id)
    .eq("owner_kind", "channel").eq("owner_id", channel.id).eq("name", "bot_token").maybeSingle();
  let creds = null;
  try { creds = secret ? parseGatewayCreds(decrypt(secret.value_enc)) : null; } catch { /* credencial ilegível: tratada abaixo */ }
  if (!creds) return reply({ error: "Credencial do gateway ausente" }, 409);

  const r = await getGatewayDriver("evolution").connect(creds);
  if (!r.ok) {
    await admin.from("gateway_instances").update({ status: "erro" }).eq("id", inst.id).eq("client_id", channel.client_id);
    return reply({ error: r.error }, 502);
  }
  if ("alreadyConnected" in r.data) {
    await admin.from("gateway_instances").update({ status: "conectado", connected_at: new Date().toISOString() }).eq("id", inst.id).eq("client_id", channel.client_id);
    return reply({ status: "conectado" });
  }
  await admin.from("gateway_instances").update({ status: "aguardando_qr" }).eq("id", inst.id).eq("client_id", channel.client_id);
  return reply({ status: "aguardando_qr", qr: r.data.qr });
}
