import { createBrowserClient } from "@supabase/ssr";

// Cliente do navegador, com a sessão de quem está logado (usado para enviar arquivos direto ao Storage).
export function createClient() {
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
}
