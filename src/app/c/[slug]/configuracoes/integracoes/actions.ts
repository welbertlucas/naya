"use server";

import { randomBytes, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { newKeyText, signBody } from "@/lib/integration-events";
import { supabaseStore } from "@/lib/integration-events-data";
import { receiveEvent } from "@/lib/integration-receive";
import { decrypt, encrypt } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Integrações (gatilho por webhook, fatia 1). Quem pode: o dono e quem tem a permissão configuracoes (conferido aqui, no servidor, a cada chamada). A gravação usa a conexão do servidor,
// porque a RLS deixa só LER (ninguém muda chave nem aviso pela API). A chave nova é devolvida UMA vez ao navegador de quem pediu e nunca vai para a URL nem para o log.
const str = (f: FormData, k: string, max = 120) => String(f.get(k) ?? "").trim().slice(0, max);
type Ctx = { admin: ReturnType<typeof createAdminClient>; clientId: string; slug: string; userId: string };
export type KeyState = { ok: boolean; message?: string; key?: string; url?: string; name?: string } | null;

async function context(slug: string): Promise<Ctx | { error: string }> {
  const user = await createClient();
  const { data: auth } = await user.auth.getUser();
  if (!auth.user) return { error: "Entre na sua conta para continuar." };
  const { data: client } = await user.from("clients").select("id, slug").eq("slug", slug.slice(0, 80)).maybeSingle();
  if (!client) return { error: "Empresa não encontrada ou sem acesso." };
  const { data: perms } = await user.rpc("my_perms", { target: client.id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("configuracoes")) return { error: "Você não tem permissão para mudar as integrações." };
  return { admin: createAdminClient(), clientId: client.id, slug: client.slug, userId: auth.user.id };
}
const back = (slug: string, message: string): never => { revalidatePath(`/c/${slug}/configuracoes/integracoes`); redirect(`/c/${slug}/configuracoes/integracoes?aviso=${encodeURIComponent(message)}`); };
// Integração do tipo EVO não tem chave de assinatura: a Naya busca no EVO e não aceita aviso pelo endereço. Sem chave, o endereço recusa tudo (401).
// Por isso nada aqui cria chave nem manda aviso de teste para ela. A tabela ausente (migration não aplicada) vale como "não é EVO".
const isEvo = async (admin: Ctx["admin"], id: string) => !!(await admin.from("evo_connectors").select("id").eq("endpoint_id", id).maybeSingle()).data;
const urlFor = (id: string) => `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/api/integracoes/${id}/avisos`;

// Cria a integração e devolve a chave UMA vez.
export async function createIntegration(_prev: KeyState, form: FormData): Promise<KeyState> {
  const slug = str(form, "slug", 80), name = str(form, "name", 80);
  const c = await context(slug);
  if ("error" in c) return { ok: false, message: c.error };
  if (name.length < 2) return { ok: false, message: "Dê um nome à integração (por exemplo, o nome do sistema)." };
  const { data, error } = await c.admin.from("integration_endpoints").insert({ client_id: c.clientId, name, created_by: c.userId }).select("id").single();
  if (error || !data) return { ok: false, message: error?.code === "42P01" ? "As integrações ainda não estão disponíveis neste ambiente." : "Não foi possível criar a integração." };
  const key = newKeyText(randomBytes(32));
  const { error: e2 } = await c.admin.from("secrets").insert({ client_id: c.clientId, owner_kind: "integration", owner_id: data.id, name: "signing_key", value_enc: encrypt(key) });
  if (e2) { await c.admin.from("integration_endpoints").delete().eq("id", data.id); return { ok: false, message: "Não foi possível guardar a chave da integração." }; }
  revalidatePath(`/c/${slug}/configuracoes/integracoes`);
  return { ok: true, key, url: urlFor(data.id), name, message: "Integração criada. Copie a chave agora: ela não será mostrada de novo." };
}

// Troca a chave: a antiga para de valer na hora; a nova aparece UMA vez.
export async function rotateKey(_prev: KeyState, form: FormData): Promise<KeyState> {
  const slug = str(form, "slug", 80), id = str(form, "id", 40);
  const c = await context(slug);
  if ("error" in c) return { ok: false, message: c.error };
  const { data: e } = await c.admin.from("integration_endpoints").select("id, name").eq("id", id).eq("client_id", c.clientId).maybeSingle();
  if (!e || (await isEvo(c.admin, e.id))) return { ok: false, message: "Integração não encontrada." };
  const key = newKeyText(randomBytes(32));
  const { error } = await c.admin.from("secrets").upsert({ client_id: c.clientId, owner_kind: "integration", owner_id: e.id, name: "signing_key", value_enc: encrypt(key), updated_at: new Date().toISOString() }, { onConflict: "client_id,owner_kind,owner_id,name" });
  if (error) return { ok: false, message: "Não foi possível trocar a chave." };
  await c.admin.from("integration_endpoints").update({ rotated_at: new Date().toISOString() }).eq("id", e.id);
  revalidatePath(`/c/${slug}/configuracoes/integracoes`);
  return { ok: true, key, url: urlFor(e.id), name: e.name, message: "Chave trocada: a antiga não vale mais. Copie a nova agora; ela não será mostrada de novo." };
}

export async function setIntegrationStatus(form: FormData) {
  const slug = str(form, "slug", 80); const c = await context(slug);
  if ("error" in c) return back(slug, c.error);
  const status = str(form, "status", 10) === "pausada" ? "pausada" : "ativa";
  const { error } = await c.admin.from("integration_endpoints").update({ status }).eq("id", str(form, "id", 40)).eq("client_id", c.clientId);
  back(slug, error ? "Não foi possível mudar a situação." : status === "pausada" ? "Integração pausada: os avisos dela são recusados." : "Integração ativada.");
}

// Domínios que podem aparecer nos links de pagamento (um por linha). Só nome de domínio, sem endereço completo.
export async function setLinkDomains(form: FormData) {
  const slug = str(form, "slug", 80); const c = await context(slug);
  if ("error" in c) return back(slug, c.error);
  const domains = [...new Set(String(form.get("domains") ?? "").split(/[\n,;]+/).map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean))];
  if (domains.length > 20 || domains.some((d) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d))) return back(slug, "Use só nomes de domínio (por exemplo, pagamentos.suaempresa.com.br), um por linha, até 20.");
  const { error } = await c.admin.from("integration_endpoints").update({ link_domains: domains }).eq("id", str(form, "id", 40)).eq("client_id", c.clientId);
  back(slug, error ? "Não foi possível salvar os domínios." : "Domínios dos links salvos.");
}

export async function deleteIntegration(form: FormData) {
  const slug = str(form, "slug", 80); const c = await context(slug);
  if ("error" in c) return back(slug, c.error);
  const id = str(form, "id", 40);
  await c.admin.from("secrets").delete().eq("client_id", c.clientId).eq("owner_kind", "integration").eq("owner_id", id);
  const { error } = await c.admin.from("integration_endpoints").delete().eq("id", id).eq("client_id", c.clientId);
  back(slug, error ? "Não foi possível remover a integração." : "Integração removida, com a chave e os avisos.");
}

// Aviso de teste: assina e envia um aviso pelo MESMO caminho do aviso de verdade (assinatura, validação, limite, registro), marcado como teste. Nada é enviado a ninguém.
export async function sendTestEvent(form: FormData) {
  const slug = str(form, "slug", 80); const c = await context(slug);
  if ("error" in c) return back(slug, c.error);
  const id = str(form, "id", 40);
  const store = supabaseStore(c.admin);
  const endpoint = await store.endpoint(id);
  if (!endpoint || endpoint.client_id !== c.clientId || (await isEvo(c.admin, id))) return back(slug, "Integração não encontrada.");
  let key: string | null = null;
  try {
    const { data } = await c.admin.from("secrets").select("value_enc").eq("client_id", c.clientId).eq("owner_kind", "integration").eq("owner_id", id).eq("name", "signing_key").maybeSingle();
    key = decrypt((data as { value_enc: string } | null)?.value_enc);
  } catch { key = null; }
  if (!key) return back(slug, "A chave desta integração não pode ser lida. Troque a chave.");
  const body = JSON.stringify({ id: `teste-${randomUUID().slice(0, 12)}`, tipo: "aviso.personalizado", teste: true, contato: { telefone: "+5511999999999", nome: "Contato de teste" }, dados: { assunto: "Aviso de teste enviado pela tela de integrações" } });
  const ts = String(Math.floor(Date.now() / 1000));
  const r = await receiveEvent(store, { endpointId: id, rawBody: body, signature: signBody(key, ts, body), timestamp: ts, now: new Date() });
  back(slug, r.status === 202 ? "Aviso de teste registrado (ele aparece na lista abaixo). Nenhuma mensagem foi enviada." : r.status === 429 ? "Limite de avisos por minuto atingido. Tente de novo em instantes." : r.status === 401 ? "A integração está pausada." : "Não foi possível registrar o aviso de teste.");
}
