import "server-only";
import { type AzureKind, type AzureUsage, fitsQuota } from "@/lib/azure-quota-rules";
import { createAdminClient } from "@/lib/supabase/admin";

// F66: lê o uso do mês somado no banco (azure_usage_month) e diz se ainda cabe. Se a leitura falhar, não cabe:
// melhor a Naya responder por escrito do que passar da cota grátis paga pela Naya.
async function usage(clientId: string | null): Promise<AzureUsage | null> {
  const { data, error } = await createAdminClient().rpc("azure_usage_month", clientId ? { target: clientId } : {});
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) return null;
  return { speechChars: Number(row.speech_chars), listenMs: Number(row.listen_ms), translationChars: Number(row.translation_chars) };
}

export async function azureAllows(kind: AzureKind, clientId: string, amount: number): Promise<boolean> {
  const [all, mine] = await Promise.all([usage(null), usage(clientId)]);
  return !!all && !!mine && fitsQuota(kind, all, mine, amount);
}
