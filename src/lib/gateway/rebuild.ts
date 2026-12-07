import { randomBytes } from "node:crypto";
import type { ConnectResult } from "@/lib/gateway/connect";
import { gatewayCredentialState, syncGatewayStatus } from "@/lib/gateway/connection";
import { gatewayProvisionConfig, provisionGatewayChannel, type ProvisionConfig } from "@/lib/gateway/provision";
import { encrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// "Refazer conexão" (F44/F30): recuperação do WhatsApp pelo celular quando a credencial do canal está AUSENTE ou ILEGÍVEL (ex.: cifrada antes de uma troca da NAYA_SECRET).
// Só servidor. A empresa vem da sessão (como connect.ts); o retorno é o mesmo ConnectResult, então a tela segue direto para o QR do canal.
//
// O que faz, nesta ordem (o banco fica coerente ANTES de qualquer coisa ser criada no gateway):
//   1. recusa se a credencial atual está em ordem E a conexão está "conectado" (para isso existe "Desconectar WhatsApp"); nada é alterado. Credencial em ordem com a conexão
//      parada (ex.: uma tentativa anterior parou no gateway) NÃO troca nada: só retoma o provisionamento do passo 4, que é idempotente (mesma instância, sem duplicar);
//   2. troca o nome da instância em gateway_instances por um NOVO (compare-and-swap no nome antigo: dois cliques simultâneos não geram duas instâncias) e marca canal e instância
//      como desconectados: o canal nunca fica "conectado" sem uma conexão estabelecida;
//   3. grava credenciais NOVAS só deste canal (webhook_secret primeiro e bot_token por último: o bot_token é o que define "credencial em ordem", então uma falha no meio
//      deixa o canal ainda recuperável por "Refazer conexão"), cifradas com a chave atual. Não lê nem decifra as antigas, não mexe na NAYA_SECRET, não apaga
//      nenhum registro e não toca nos segredos de outros canais;
//   4. provisiona (cria a instância nova no gateway e o webhook) pelo MESMO caminho de "Conectar WhatsApp". Falha aqui deixa credenciais legíveis e estado "desconectado":
//      "Conectar WhatsApp" continua de onde parou, sem criar instância duplicada (o nome da instância já é o novo).
// LIMITE: a instância ANTIGA continua existindo no gateway (não há como removê-la sem a credencial antiga) e o aparelho pareado a ela pode continuar conectado lá até alguém
// fazer logout no celular ou na administração do gateway. Nada aqui a apaga.
const MESSAGE = {
  nao_autenticado: "Entre na sua conta para refazer a conexão do WhatsApp.",
  sem_permissao: "Você não tem permissão para refazer a conexão do WhatsApp desta empresa.",
  configuracao_ausente: "A conexão do WhatsApp pelo celular ainda não está disponível neste ambiente. Fale com a equipe Naya.",
  gateway_indisponivel: "A nova conexão foi preparada, mas não foi possível falar com o serviço de conexão do WhatsApp agora. Use \"Conectar WhatsApp\" para continuar.",
  falha: "Não foi possível refazer a conexão do WhatsApp. Tente de novo; se continuar, fale com a equipe Naya.",
  nao_precisa: "A credencial desta conexão está em ordem. Para trocar de aparelho, use \"Desconectar WhatsApp\".",
  em_andamento: "Já existe uma tentativa de refazer a conexão em andamento. Aguarde alguns instantes e atualize a página.",
  sem_canal: "Não há conexão do WhatsApp pelo celular para refazer nesta empresa.",
} as const;
const no = (code: "nao_autenticado" | "sem_permissao" | "configuracao_ausente" | "gateway_indisponivel" | "falha", message: string = MESSAGE[code]): ConnectResult => ({ ok: false, code, message });
const isEnsaio = (settings: unknown) => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).f44_ensaio === true;

export async function rebuildGatewayForSession(slug: string): Promise<ConnectResult> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return no("nao_autenticado");

  // Pela sessão: empresa que o usuário não enxerga responde igual a "sem permissão".
  const { data: client } = await supabase.from("clients").select("id").eq("slug", String(slug ?? "").slice(0, 200)).maybeSingle();
  if (!client) return no("sem_permissao");
  const { data: perms } = await supabase.rpc("my_perms", { target: client.id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) return no("sem_permissao");

  const cfg = gatewayProvisionConfig();
  if (!cfg.ok) return no("configuracao_ausente");

  const db = createAdminClient();
  // O mesmo canal que o card e o provisionamento usam: o mais antigo whatsapp_gateway que não é de ensaio.
  const { data: channels } = await db.from("channels").select("id, settings").eq("client_id", client.id).eq("kind", "whatsapp_gateway").order("created_at");
  const channelId = (channels ?? []).find((c) => !isEnsaio(c.settings))?.id as string | undefined;
  if (!channelId) return no("falha", MESSAGE.sem_canal);
  const ref = { clientId: client.id as string, channelId };

  const cred = await gatewayCredentialState(db, ref);
  const { data: current } = await db.from("gateway_instances").select("status").eq("client_id", ref.clientId).eq("channel_id", channelId).maybeSingle();
  if (cred.status === "ok") {
    if (current?.status === "conectado") return no("falha", MESSAGE.nao_precisa);
    return finish(db, ref, cfg.config); // retomada: credencial e instância já são as novas; não troca nada
  }

  // 2. Instância nova no banco (compare-and-swap no nome antigo) e estado desconectado.
  const instanceName = `naya-${channelId}-${randomBytes(4).toString("hex")}`;
  const { data: inst } = await db.from("gateway_instances").select("id, instance_name").eq("client_id", ref.clientId).eq("channel_id", channelId).maybeSingle();
  if (inst) {
    const { error } = await db.from("gateway_instances").update({ instance_name: instanceName, status: "desconectado", down_alert_at: new Date().toISOString() }) // F47: refazer é de propósito, sem e-mail de queda
      .eq("id", inst.id).eq("client_id", ref.clientId).eq("channel_id", channelId).eq("instance_name", inst.instance_name);
    if (error) return no("falha");
    const { data: now } = await db.from("gateway_instances").select("instance_name").eq("client_id", ref.clientId).eq("channel_id", channelId).maybeSingle();
    if (now?.instance_name !== instanceName) return no("falha", MESSAGE.em_andamento); // outra tentativa trocou o nome primeiro
  } else {
    const { error } = await db.from("gateway_instances").insert({ client_id: ref.clientId, channel_id: channelId, driver: "evolution", instance_name: instanceName, status: "desconectado" });
    if (error) return no("falha", error.code === "23505" ? MESSAGE.em_andamento : MESSAGE.falha);
  }
  try { await syncGatewayStatus(db, ref, "desconectado"); } catch { return no("falha"); }

  // 3. Credenciais novas, só deste canal. Sobrescreve exatamente os dois registros do canal (as chaves únicas são as do provisionamento); não apaga nada.
  const put = (name: string, value: string) => db.from("secrets").upsert(
    { client_id: ref.clientId, owner_kind: "channel", owner_id: channelId, name, value_enc: encrypt(value), updated_at: new Date().toISOString() },
    { onConflict: "client_id,owner_kind,owner_id,name" },
  );
  try {
    if ((await put("webhook_secret", randomBytes(32).toString("base64url"))).error) return no("falha");
    const creds = JSON.stringify({ baseUrl: cfg.config.baseUrl, instance: instanceName, token: randomBytes(24).toString("hex") });
    if ((await put("bot_token", creds)).error) return no("falha");
  } catch { return no("falha"); } // sem a mensagem original: pode citar valores

  return finish(db, ref, cfg.config);
}

// 4. Instância no gateway e webhook, pelo caminho normal ("Conectar WhatsApp"): idempotente, reaproveita a instância se já existe com este token.
async function finish(db: ReturnType<typeof createAdminClient>, ref: { clientId: string; channelId: string }, config: ProvisionConfig): Promise<ConnectResult> {
  const r = await provisionGatewayChannel(db, { clientId: ref.clientId, config });
  if (!r.ok) return no(r.step === "gateway" || r.step === "webhook" ? "gateway_indisponivel" : "falha");
  return { ok: true, channelId: r.channelId, instanceName: r.instanceName, status: "desconectado", instanceCreated: r.instanceCreated, webhookConfigured: true };
}
