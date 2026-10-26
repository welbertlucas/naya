import "server-only";
import { createClient } from "@/lib/supabase/server";

// Modalidades da empresa (tabela company_modalities, migração 20261214000016). A leitura é tolerante: sem a tabela (migração ainda não aplicada) ou com erro, devolve `available: false`
// e a lista vazia, e a Naya responde como antes.
export type CompanyModality = {
  id: string; bank_key: string | null; name: string; what_is: string | null; purpose: string | null; benefits: string | null; care_note: string | null; audience: string | null;
  active: boolean; sort: number; updated_at: string;
};
type Db = Awaited<ReturnType<typeof createClient>>;

export async function loadModalities(clientId: string, db?: Db): Promise<{ available: boolean; rows: CompanyModality[] }> {
  try {
    const supabase = db ?? await createClient();
    const { data, error } = await supabase.from("company_modalities").select("id, bank_key, name, what_is, purpose, benefits, care_note, audience, active, sort, updated_at").eq("client_id", clientId).order("sort").order("name");
    if (error) return { available: false, rows: [] };
    return { available: true, rows: (data ?? []) as CompanyModality[] };
  } catch {
    return { available: false, rows: [] };
  }
}
