import "server-only";
import { type Brand, NAYA_BRAND } from "@/lib/brand-kit";
import { formatPhone } from "@/lib/cnpj";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Marca usada nas artes, relatórios e páginas públicas: cores do Naya + nome, telefone e site da empresa.
// (O kit da marca de cada empresa, com logo, cores e fontes próprias, entra depois.)
export async function getBrand(clientId: string, admin = false): Promise<Brand> {
  const db = admin ? createAdminClient() : await createClient();
  const { data: c } = await db.from("clients").select("name, phone, email").eq("id", clientId).maybeSingle();
  if (!c) return NAYA_BRAND;
  return { ...NAYA_BRAND, name: c.name, whatsapp: c.phone ? formatPhone(c.phone) : null, site: null };
}
