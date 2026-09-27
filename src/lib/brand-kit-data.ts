import "server-only";
import { type Brand, NAYA_BRAND } from "@/lib/brand-kit";

// Kit da marca de cada empresa (logo, cores e fontes) entra depois; por enquanto, o padrão Naya.ia.
export async function getBrand(clientId: string): Promise<Brand> {
  void clientId;
  return NAYA_BRAND;
}
