import "server-only";
import { createHash } from "node:crypto";
import type { Ctx } from "@/lib/assistant";
import { toolSpecs } from "@/lib/assistant-ai";
import { toolBlocked } from "@/lib/tool-perms";
import { createAdminClient } from "@/lib/supabase/admin";
import { blockedPermissions } from "@/lib/module-access";
import { getModuleAccessAdmin, noteShadow } from "@/lib/module-access-data";

export async function authorize(token: string) {
  if (!/^ny_[0-9a-f]{48}$/.test(token)) return null;
  const admin = createAdminClient();
  const { data: row } = await admin.from("mcp_tokens").select("id, client_id, user_id, user_name, revoked_at, clients:clients!mcp_tokens_client_id_fkey(id, slug, name, demo)")
    .eq("token_hash", createHash("sha256").update(token).digest("hex")).maybeSingle();
  if (!row || row.revoked_at) return null;
  const client = row.clients as unknown as { id: string; slug: string; name: string; demo: boolean | null } | null;
  // F23-B: o MCP ainda é piloto (endereço secreto, sem OAuth) e só vale para empresa de demonstração. Conferido a cada
  // chamada, então tokens antigos de empresa real também param. Sem o dado (ausente ou nulo), nega.
  if (!client || client.demo !== true) return null;

  // A pessoa ainda precisa estar na empresa e ter a permissão "Naya via MCP" (senão o endereço para de funcionar).
  // As ferramentas seguem as permissões do perfil dela.
  const [{ data: member }, { data: staff }] = await Promise.all([
    admin.from("members").select("roles:roles!members_role_id_fkey(is_owner, perms)").eq("client_id", client.id).eq("user_id", row.user_id).maybeSingle(),
    admin.from("naya_staff").select("user_id").eq("user_id", row.user_id).maybeSingle(),
  ]);
  if (!member && !staff) return null;
  const role = member?.roles as unknown as { is_owner: boolean; perms: string[] } | null;
  // F23-C: equipe Naya SEM vínculo com a empresa só consulta (nenhuma ferramenta de escrita, nem pedido). Quem tem vínculo,
  // inclusive da equipe Naya, segue o perfil dele; "ver tudo" vale só para o Dono ou, sem vínculo, para a consulta.
  const staffOnly = !member && !!staff;
  const all = staffOnly || !!role?.is_owner;
  const can = (perm: string | readonly string[] | null) => perm === null || all || [perm].flat().some((p) => (role?.perms ?? []).includes(p));
  if (!can("conectores")) return null; // sem a permissão "Naya via MCP", o endereço para de funcionar

  // Módulo comercial desligado (enforcement = on): as ferramentas da área somem, mesmo para o Dono. Lido com a chave do servidor (o MCP não tem sessão).
  const access = await getModuleAccessAdmin(client.id);
  noteShadow(client.id, access, "mcp:tools");
  const blocked = blockedPermissions(access);
  if (blocked.includes("conectores")) return null; // módulo "Naya via MCP" desligado (hoje na plataforma inteira): o endereço para de funcionar, até para o Dono

  await admin.from("mcp_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", row.id);
  const ctx: Ctx = { supabase: admin as unknown as Ctx["supabase"], client };
  const requester = { userId: row.user_id, name: row.user_name };
  const tools = Object.fromEntries(Object.entries(toolSpecs(ctx, "mcp", [], requester)).filter(([, t]) => can(t.perm) && !(staffOnly && t.write) && !toolBlocked(t.perm, blocked)));
  return { client, tools };
}
