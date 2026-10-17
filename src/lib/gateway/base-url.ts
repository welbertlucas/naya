// Endereço do gateway (GATEWAY_BASE_URL) lido e validado num lugar só: o provisionamento (provision.ts) e a conferência da F47 (health.ts) usam esta mesma regra.
// Sem endereço válido devolve null (nunca lança nem cita o valor). Só servidor; o valor não sai daqui para log, erro nem navegador.
type Env = Record<string, string | undefined>;

export function gatewayBaseUrlFromEnv(env: Env = process.env): string | null {
  const baseUrl = (env.GATEWAY_BASE_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^\s/]+/.test(baseUrl) ? baseUrl : null;
}
