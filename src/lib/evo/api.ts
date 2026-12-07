import { EVO_BASE } from "@/lib/evo/rules";

// Único caminho HTTP até a API do EVO. Só GET (o token da Naya só tem permissões de consulta, E3). Cada chamada passa antes pelo teto da Naya (E2) e espera
// um intervalo (o EVO aceita 5 por segundo). O erro devolve só uma categoria e o código HTTP: nunca a URL com parâmetros, o corpo da resposta, o DNS ou o token.
export type EvoFailure = "teto" | "limite" | "bloqueado" | "credencial" | "fora_do_ar" | "resposta";
export type EvoResult = { ok: true; data: unknown } | { ok: false; kind: EvoFailure; status: number | null };
export type EvoGet = (path: string, params: Record<string, string | number>) => Promise<EvoResult>;
type Fetch = typeof fetch;
const TRANSIENT_401 = /timeout|login process|connection was successfully established/i;

export function evoClient(creds: { dns: string; token: string }, o: { take: () => boolean; fetchFn?: Fetch; spacingMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> }): EvoGet {
  const auth = `Basic ${Buffer.from(`${creds.dns}:${creds.token}`).toString("base64")}`;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let calls = 0;
  return async (path, params) => {
    if (!o.take()) return { ok: false, kind: "teto", status: null };
    if (calls++ > 0) await sleep(o.spacingMs ?? 1200);
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const res = await (o.fetchFn ?? fetch)(`${EVO_BASE}${path}?${qs}`, { headers: { Authorization: auth, Accept: "application/json" }, signal: AbortSignal.timeout(o.timeoutMs ?? 15000), cache: "no-store", redirect: "error" }).catch(() => null);
    if (!res) return { ok: false, kind: "fora_do_ar", status: null };
    if (!res.ok) {
      // 401 passageiro: o EVO responde 401 quando ele mesmo está sobrecarregado ("Timeout expired") ou não consegue entrar no próprio banco
      // ("...error occurred during the login process"); a mesma credencial funciona antes e depois (visto no Atlas). Isso é "fora do ar", não credencial:
      // não desliga o conector. O texto só é lido para decidir; nunca sai daqui.
      const text = res.status === 401 ? (await res.text().catch(() => "")).slice(0, 2000) : (await res.body?.cancel().catch(() => undefined), "");
      const passing = res.status === 401 && TRANSIENT_401.test(text);
      const kind: EvoFailure = res.status === 429 ? "limite" : res.status === 423 ? "bloqueado" : passing ? "fora_do_ar" : res.status === 401 || res.status === 403 ? "credencial" : res.status >= 500 ? "fora_do_ar" : "resposta";
      return { ok: false, kind, status: res.status };
    }
    try { return { ok: true, data: JSON.parse(await res.text()) }; } catch { return { ok: false, kind: "resposta", status: res.status }; }
  };
}

// O que cada falha faz com o conector: 423 e credencial recusada desligam (E10); o resto só encerra a rodada, que tenta de novo mais tarde (até 3 vezes no dia).
export const DISABLES: Partial<Record<EvoFailure, string>> = {
  bloqueado: "O EVO bloqueou o token por consumo excessivo (423). Fale com o suporte da W12 antes de religar.",
  credencial: "O EVO recusou o DNS ou o token. Confira o token no EVO e salve de novo.",
};
export const FAILURE_TEXT: Record<EvoFailure, string> = {
  teto: "Teto de requisições da Naya atingido (10 por dia, 300 por mês).", limite: "O EVO pediu para esperar (limite de requisições).",
  bloqueado: DISABLES.bloqueado!, credencial: DISABLES.credencial!, fora_do_ar: "O EVO não respondeu.", resposta: "Resposta inesperada do EVO.",
};
