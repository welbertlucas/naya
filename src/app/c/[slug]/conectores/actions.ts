"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type McpState = { url?: string; error?: string } | null;

// Gera o endereço do conector para a pessoa logada. O endereço completo aparece uma única vez (o banco guarda só o hash).
export async function createMcpToken(_prev: McpState, form: FormData): Promise<McpState> {
  const slug = String(form.get("slug") ?? "");
  const name = String(form.get("name") ?? "").trim().slice(0, 60) || "Minha IA";
  const supabase = await createClient();
  const [{ data: client }, { data: auth }] = await Promise.all([
    supabase.from("clients").select("id, demo").eq("slug", slug).maybeSingle(),
    supabase.auth.getUser(),
  ]);
  if (!client || !auth.user) return { error: "Sem acesso a esta empresa." };
  if (client.demo !== true) return { error: "O conector MCP ainda está em fase de piloto e só está disponível para empresas de demonstração. Ele será liberado para empresas reais quando tiver login seguro." };
  const { data: perms } = await supabase.rpc("my_perms", { target: client.id });
  const list = (perms as string[] | null) ?? [];
  if (!list.includes("*") && !list.includes("conectores")) return { error: "Seu perfil não tem a permissão “Naya via MCP”. Peça ao dono em Configurações › Usuários e permissões." };
  const { count } = await supabase.from("mcp_tokens").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("user_id", auth.user.id).is("revoked_at", null);
  if ((count ?? 0) >= 10) return { error: "Você já tem 10 conexões ativas. Revogue alguma antes de criar outra." };
  const { data: me } = await supabase.rpc("my_name", { target: client.id });

  const token = `ny_${randomBytes(24).toString("hex")}`;
  const { error } = await createAdminClient().from("mcp_tokens").insert({
    client_id: client.id, user_id: auth.user.id, user_name: (me as string | null) ?? auth.user.email, name,
    token_hash: createHash("sha256").update(token).digest("hex"),
  });
  if (error) return { error: "Não foi possível gerar o endereço." };
  const h = await headers();
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "") || `https://${h.get("host")}`;
  revalidatePath(`/c/${slug}/conectores`);
  return { url: `${site}/api/mcp/${token}` };
}

export async function revokeMcpToken(form: FormData) {
  const slug = String(form.get("slug") ?? "");
  const supabase = await createClient();
  await supabase.from("mcp_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", String(form.get("id") ?? ""));
  revalidatePath(`/c/${slug}/conectores`);
}
