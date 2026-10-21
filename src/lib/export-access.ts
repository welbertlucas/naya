import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { MODULE_OFF_MESSAGE } from "@/lib/module-access";
import { permBlockedByModule } from "@/lib/module-access-data";

// Porteiro e auditoria de TODA exportação: precisa da permissão da tela de origem E da permissão "exportar_dados", e cada arquivo gerado
// deixa um registro (quem, quando, empresa, tipo, escopo, quantidade). Se o registro não puder ser gravado, o arquivo NÃO é entregue.
export type ExportActor = { supabase: Awaited<ReturnType<typeof createClient>>; clientId: string; slug: string; userId: string; userName: string };

export async function exportGate(slug: string, modulePerm: string): Promise<ExportActor | Response> {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) return new Response("Entre na sua conta para exportar.", { status: 401 });
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return new Response("Empresa não encontrada", { status: 404 });
  const [{ data: mod }, { data: exp }] = await Promise.all([
    supabase.rpc("has_perm", { target: client.id, perm: modulePerm }),
    supabase.rpc("has_perm", { target: client.id, perm: "exportar_dados" }),
  ]);
  if (mod !== true) return new Response("O seu perfil não tem acesso a esses dados.", { status: 403 });
  if (await permBlockedByModule(client.id, modulePerm, `export:${modulePerm}`)) return new Response(MODULE_OFF_MESSAGE, { status: 403 });
  if (exp !== true) return new Response("O seu perfil não tem permissão para exportar dados. Peça a quem administra os usuários.", { status: 403 });
  const { data: name } = await supabase.rpc("my_name", { target: client.id });
  return { supabase, clientId: client.id, slug, userId: user.user.id, userName: (name as string | null) ?? "Equipe" };
}

export type ExportRecord = { dataset: string; scope: "selecionados" | "filtro" | "todos"; count: number; fields: string[]; filters?: Record<string, unknown>; fileName: string };

export async function logExport(a: ExportActor, r: ExportRecord): Promise<boolean> {
  const { error } = await createAdminClient().from("export_log").insert({
    client_id: a.clientId, user_id: a.userId, user_name: a.userName, dataset: r.dataset, scope: r.scope, record_count: r.count,
    fields: r.fields, filters: r.filters ?? {}, file_name: r.fileName,
  });
  return !error;
}
