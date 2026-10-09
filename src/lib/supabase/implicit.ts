import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { assertSafeBackend } from "@/lib/env-guard";

// Cliente só para pedir e-mails de acesso (link e troca de senha) no modo "implícito":
// o link funciona em qualquer navegador ou aparelho (não depende do navegador em que foi pedido).
export function createImplicitClient() {
  assertSafeBackend();
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
