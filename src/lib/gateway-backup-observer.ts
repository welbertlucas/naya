import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { retryOnceOnFutureJwt } from "@/lib/transient-auth";
import {
  GATEWAY_BACKUP_REPO, GATEWAY_BACKUP_TAG, GATEWAY_BACKUP_VERIFY_LIMIT, digestAgrees, listCandidates, parseShaFile,
} from "@/lib/gateway-backup-rules";

// F47: observador do backup do gateway. A cada rodada do worker, consulta o release do GitHub (token SÓ DE LEITURA, GATEWAY_BACKUP_GH_TOKEN) e
// guarda em worker_heartbeats (linha 'gateway_backup') a DATA DO ÚLTIMO BACKUP VÁLIDO (a data do arquivo, não a da consulta). O endpoint público
// /api/health/gateway-backup só olha essa data: se o GitHub cair, a data antiga continua valendo até envelhecer (36 h); se o token vencer, nenhuma
// data nova é gravada e o alarme dispara quando o último backup envelhecer. Falhar de forma segura, nunca em silêncio.
// REGRA DE OURO (igual ao batimento do worker): nunca lança, nunca altera o resultado do worker, nunca imprime o token.
const WORKER = "gateway_backup";
const TIMEOUT_MS = 8000;
const MAX_RELEASE_CHARS = 2_000_000;
const MAX_SHA_CHARS = 1024;
const API = "https://api.github.com";

export type ObserveStatus = "ok" | "sem_token" | "sem_backup_valido" | "erro_github" | "erro_gravacao";
export type ObserveResult = { status: ObserveStatus; reason?: string; candidates?: number };
export type ObserveDeps = { token?: string; fetchImpl?: typeof fetch; now?: () => number; db?: () => ReturnType<typeof createAdminClient> };

type Fetched = { ok: true; text: string } | { ok: false; reason: string };

const lastLogged = new Map<string, string>(); // só neste processo: evita repetir o mesmo aviso a cada 5 minutos

function warnOnce(key: string, message: string) {
  if (lastLogged.get(key) === message) return;
  lastLogged.set(key, message);
  console.warn(`gateway-backup-observador: ${message}`); // só códigos fixos: nunca token, URL nem texto vindo do GitHub
}

function classify(status: number): string {
  if (status === 401 || status === 403) return "github_auth";
  if (status === 404) return "release_nao_encontrado";
  if (status === 429) return "github_limite";
  if (status >= 500) return "github_indisponivel";
  return `http_${status}`;
}

async function fetchText(f: typeof fetch, url: string, token: string, accept: string, maxChars: number): Promise<Fetched> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await f(url, {
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${token}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "naya-gateway-backup-observer" },
    });
    if (!res.ok) return { ok: false, reason: classify(res.status) };
    const text = await res.text();
    if (text.length > maxChars) return { ok: false, reason: "resposta_grande_demais" };
    return { ok: true, text };
  } catch {
    return { ok: false, reason: "sem_resposta" }; // timeout, DNS ou rede: o texto do erro não é gravado
  } finally {
    clearTimeout(timer);
  }
}

async function record(db: ReturnType<typeof createAdminClient>, row: Record<string, unknown>): Promise<boolean> {
  try {
    // Upsert idempotente: repetir uma vez o 401 transitório de JWT não tem efeito colateral. Só as colunas enviadas mudam (last_ok_at só entra no sucesso).
    const { error } = await retryOnceOnFutureJwt(
      () => db.from("worker_heartbeats").upsert({ worker: WORKER, ...row }, { onConflict: "worker" }),
      () => console.warn("gateway-backup-observador: JWT no futuro; tentando mais uma vez"),
    );
    if (error) { warnOnce("gravacao", `falha ao gravar o batimento (${error.message.slice(0, 120)})`); return false; }
    return true;
  } catch (e) {
    warnOnce("gravacao", `falha ao gravar o batimento (${(e instanceof Error ? e.message : "erro").slice(0, 120)})`);
    return false;
  }
}

export async function observeGatewayBackup(deps: ObserveDeps = {}): Promise<ObserveResult> {
  try {
    const token = (deps.token ?? process.env.GATEWAY_BACKUP_GH_TOKEN ?? "").trim();
    if (!token) return { status: "sem_token" }; // não configurado: não grava nada; o endpoint segue 503 até existir um backup observado
    const f = deps.fetchImpl ?? fetch;
    const now = deps.now ?? Date.now;
    const db = (deps.db ?? createAdminClient)();
    const started = new Date(now()).toISOString();
    const fail = async (status: ObserveStatus, reason: string, candidates?: number): Promise<ObserveResult> => {
      warnOnce(reason, `sem backup válido observado (${reason})`);
      const saved = await record(db, { last_started_at: started, last_finished_at: new Date(now()).toISOString(), last_error: reason, last_result: { candidates: candidates ?? null } });
      return { status: saved ? status : "erro_gravacao", reason, candidates };
    };

    const rel = await fetchText(f, `${API}/repos/${GATEWAY_BACKUP_REPO}/releases/tags/${GATEWAY_BACKUP_TAG}`, token, "application/vnd.github+json", MAX_RELEASE_CHARS);
    if (!rel.ok) return fail("erro_github", rel.reason);
    let release: unknown;
    try { release = JSON.parse(rel.text); } catch { return fail("erro_github", "resposta_ilegivel"); }

    const candidates = listCandidates(release, now());
    if (candidates.length === 0) return fail("sem_backup_valido", "sem_backup_valido", 0);

    for (const c of candidates.slice(0, GATEWAY_BACKUP_VERIFY_LIMIT)) {
      const sha = await fetchText(f, `${API}/repos/${GATEWAY_BACKUP_REPO}/releases/assets/${c.sha.id}`, token, "application/octet-stream", MAX_SHA_CHARS);
      if (!sha.ok) return fail("erro_github", sha.reason, candidates.length); // não deu para conferir: não afirma nada, não grava data nova
      const hex = parseShaFile(sha.text, c.age.name);
      if (!hex || !digestAgrees(c.age.digest, hex)) continue; // checksum publicado não bate com o arquivo: este backup NÃO vale; tenta o anterior
      const saved = await record(db, {
        last_started_at: started,
        last_finished_at: new Date(now()).toISOString(),
        last_ok_at: new Date(c.age.createdAt).toISOString(), // a data do BACKUP, não a da consulta
        last_error: null,
        last_result: { candidates: candidates.length, verified: true },
      });
      return saved ? { status: "ok", candidates: candidates.length } : { status: "erro_gravacao", reason: "gravacao", candidates: candidates.length };
    }
    return fail("sem_backup_valido", "checksum_nao_confere", candidates.length);
  } catch {
    return { status: "erro_github", reason: "excecao" }; // última rede de proteção: o worker nunca vê uma exceção daqui
  }
}
