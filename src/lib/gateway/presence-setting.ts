import { aiReplyEnabled, mergeAiReply } from "@/lib/gateway/ai-reply";
import { mergePresence, presenceEnabled } from "@/lib/presence";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Ligar/desligar "Mostrar digitando/gravando antes de responder" no canal WhatsApp pelo celular (Configurações → Canais). Só o id do canal e o novo valor entram;
// empresa e permissão saem da sessão e do banco (mesma regra do restante do card: RLS + permissão "configuracoes"). Mescla a chave em channels.settings
// (mergePresence) e confere o que ficou gravado: o resultado sempre diz o valor REAL do banco, nunca um sucesso presumido.
export type PresenceResult = { ok: true; enabled: boolean } | { ok: false; error: string; enabled?: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isEnsaio = (s: unknown) => !!s && typeof s === "object" && (s as Record<string, unknown>).f44_ensaio === true;
const fail = (error: string, enabled?: boolean): PresenceResult => ({ ok: false, error, ...(enabled === undefined ? {} : { enabled }) });

// Um pedido por canal e opção de cada vez (clique duplo, duas abas): o segundo recebe um aviso em vez de gravar por cima. Em memória, por instância do servidor.
const busy = new Set<string>();

export async function setGatewayPresence(channelId: string, on: boolean): Promise<PresenceResult> {
  return setGatewayFlag(channelId, on, presenceEnabled, mergePresence);
}

// F55 (a): "A Naya responde neste WhatsApp" (settings.ai_reply). Mesmas regras e conferência do "digitando".
export async function setGatewayAiReply(channelId: string, on: boolean): Promise<PresenceResult> {
  return setGatewayFlag(channelId, on, aiReplyEnabled, mergeAiReply);
}

async function setGatewayFlag(channelId: string, on: boolean, read: (settings: unknown) => boolean, merge: (settings: unknown, on: boolean) => Record<string, unknown>): Promise<PresenceResult> {
  if (!UUID.test(channelId)) return fail("Canal não encontrado.");
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return fail("Entre na sua conta.");

  // Pela sessão: canal de outra empresa não aparece (RLS). Só o canal do card (WhatsApp pelo celular, fora do ensaio) tem esta opção.
  const { data: channel } = await supabase.from("channels").select("id, client_id, kind, settings").eq("id", channelId).maybeSingle();
  if (!channel || channel.kind !== "whatsapp_gateway" || isEnsaio(channel.settings)) return fail("Canal não encontrado.");
  const { data: perms } = await supabase.rpc("my_perms", { target: channel.client_id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) return fail("Você não tem permissão para mudar as configurações.", read(channel.settings));

  if (busy.has(channel.id)) return fail("Já estamos salvando uma opção deste canal. Aguarde um instante.", read(channel.settings));
  busy.add(channel.id);
  try {
    const db = createAdminClient();
    const { data: current } = await db.from("channels").select("settings").eq("id", channel.id).eq("client_id", channel.client_id).maybeSingle();
    if (!current) return fail("Canal não encontrado.");
    if (read(current.settings) === on) return { ok: true, enabled: on }; // já está assim: nada a gravar
    const { error } = await db.from("channels").update({ settings: merge(current.settings, on) }).eq("id", channel.id).eq("client_id", channel.client_id);
    const { data: saved } = await db.from("channels").select("settings").eq("id", channel.id).eq("client_id", channel.client_id).maybeSingle();
    const now = saved ? read(saved.settings) : undefined;
    if (error || !saved) return fail("Não foi possível salvar. Tente de novo.", now);
    if (now !== on) return fail("A alteração não foi confirmada. Tente de novo.", now);
    return { ok: true, enabled: now };
  } finally {
    busy.delete(channel.id);
  }
}
