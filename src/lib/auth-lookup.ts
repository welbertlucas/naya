import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";

// F65: o login de um e-mail, buscado direto no banco (auth_user_id_by_email, só service_role). Substitui o listUsers com perPage 1000,
// que acima de 1.000 usuários não achava o login. Devolve só o id; e-mail vazio ou erro de leitura = null (quem chama trata como "sem login").
export async function userIdByEmail(admin: ReturnType<typeof createAdminClient>, email: string): Promise<string | null> {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e.includes("@")) return null;
  const { data, error } = await admin.rpc("auth_user_id_by_email", { p_email: e });
  if (error) throw new Error(`erro ao procurar o login: ${error.code ?? "desconhecido"}`);
  return typeof data === "string" ? data : null;
}
