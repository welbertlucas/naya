import "server-only";
import { createClient } from "@supabase/supabase-js";

// Cliente com a chave secreta: ignora as regras de acesso.
// Use só no servidor, em rotas que validam a origem por conta própria (ex.: webhook).
export function createAdminClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
