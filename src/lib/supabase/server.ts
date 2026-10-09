import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { assertSafeBackend } from "@/lib/env-guard";

// Cliente com a sessão de quem está logado. Respeita as regras de acesso (RLS).
export async function createClient() {
  assertSafeBackend();
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Chamado de um Server Component: o proxy já renova a sessão.
          }
        },
      },
    },
  );
}
