import "server-only";
import { type Brand, NAYA_BRAND, toBrand } from "@/lib/brand-kit";
import { formatPhone } from "@/lib/cnpj";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Marca usada nas artes, relatórios e páginas públicas (painel: com a sessão; páginas públicas: com a chave do
// servidor). Vale o kit da empresa (Configurações → Kit da marca); o que o kit não define cai no padrão Naya.ia,
// com nome e telefone vindos do cadastro da empresa.
export async function getBrand(clientId: string, admin = false): Promise<Brand> {
  const db = admin ? createAdminClient() : await createClient();
  const [{ data: c }, { data: kit }] = await Promise.all([
    db.from("clients").select("name, phone, email").eq("id", clientId).maybeSingle(),
    db.from("brand_kits").select("*").eq("client_id", clientId).maybeSingle(),
  ]);
  if (!c) return NAYA_BRAND;
  const brand = toBrand(kit);
  return { ...brand, name: brand.name ?? c.name, whatsapp: brand.whatsapp ?? (c.phone ? formatPhone(c.phone) : null) };
}
