"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { checkChargeText } from "@/lib/dispatch-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Lista de cobrança (parte 2a): mudar o texto e tirar ou devolver alguém da lista. Só o dono (C7; a equipe Naya também, como em todo o painel), conferido aqui a cada chamada
// pela permissão REAL (não pelo "ver como"). A RLS deixa só LER, então a gravação usa a conexão do servidor, sempre presa à empresa e à lista EM ABERTO. Nada aqui envia mensagem.
const str = (f: FormData, k: string, max = 120) => String(f.get(k) ?? "").trim().slice(0, max);
const page = (slug: string) => `/c/${slug}/campanhas/cobrancas`;
const back = (slug: string, message: string): never => { revalidatePath(page(slug)); redirect(`${page(slug)}?aviso=${encodeURIComponent(message)}`); };

async function ownerContext(slug: string): Promise<{ admin: ReturnType<typeof createAdminClient>; clientId: string; userId: string } | { error: string }> {
  const user = await createClient();
  const { data: auth } = await user.auth.getUser();
  if (!auth.user) return { error: "Entre na sua conta para continuar." };
  const { data: client } = await user.from("clients").select("id").eq("slug", slug.slice(0, 80)).maybeSingle();
  if (!client) return { error: "Empresa não encontrada ou sem acesso." };
  const { data: perms } = await user.rpc("my_perms", { target: client.id });
  if (!((perms as string[] | null) ?? []).includes("*")) return { error: "Só o dono da conta pode mudar a mensagem e a lista de cobrança." };
  return { admin: createAdminClient(), clientId: client.id, userId: auth.user.id };
}

export async function saveChargeText(form: FormData) {
  const slug = str(form, "slug", 80);
  const c = await ownerContext(slug);
  if ("error" in c) return back(slug, c.error);
  const body = String(form.get("body") ?? "").trim().slice(0, 2000);
  const check = checkChargeText(body);
  if (!check.ok) return back(slug, check.error);
  const { error } = await c.admin.from("integration_message_texts").upsert({ client_id: c.clientId, event_type: "cobranca.falhou", body, updated_by: c.userId, updated_at: new Date().toISOString() }, { onConflict: "client_id,event_type" });
  if (error) return back(slug, "Não foi possível salvar a mensagem.");
  back(slug, check.warnings.length ? `Mensagem salva. Atenção: ${check.warnings.join(" ")}` : "Mensagem salva. Nenhuma mensagem foi enviada.");
}

// Tirar da lista (ou devolver). Só itens da lista em aberto; cancelado por pagamento não volta à mão (precisa de um aviso novo do sistema).
export async function setItemIncluded(form: FormData) {
  const slug = str(form, "slug", 80);
  const c = await ownerContext(slug);
  if ("error" in c) return back(slug, c.error);
  const include = str(form, "include", 3) === "sim";
  const { data: list } = await c.admin.from("dispatch_lists").select("id").eq("client_id", c.clientId).eq("kind", "cobranca").eq("status", "aberta").maybeSingle();
  if (!list) return back(slug, "Não há lista em aberto.");
  const { data, error } = await c.admin.from("dispatch_items")
    .update(include ? { status: "incluido", reason: null, updated_at: new Date().toISOString() } : { status: "removido_pelo_dono", reason: "você tirou da lista", updated_at: new Date().toISOString() })
    .eq("id", str(form, "id", 40)).eq("client_id", c.clientId).eq("list_id", list.id).eq("status", include ? "removido_pelo_dono" : "incluido").select("id");
  if (error || !data?.length) return back(slug, "Não foi possível mudar este contato (a lista pode ter mudado). Atualize a página.");
  back(slug, include ? "Contato de volta na lista." : "Contato tirado da lista.");
}
