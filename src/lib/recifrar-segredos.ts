import "server-only";
import { currentKeyId, decrypt, encrypt, UndecryptableSecretError } from "@/lib/secrets";

// F30: recifra public.secrets para o formato v2 com a NAYA_SECRET atual. Lógica pura sobre um "store" (o script de linha de comando liga o store ao
// Supabase); por isso dá para testar tudo sem banco. NUNCA devolve nem registra value_enc, texto original, chaves ou mensagens de erro do banco:
// só contagens, ids de linha e categoria (owner_kind/name).
//
// Regras: lotes pequenos por id; abre com a chave atual ou a NAYA_SECRET_PREVIOUS (decrypt já tenta as duas); recifra com a atual e confere que o novo
// valor abre e dá o mesmo texto ANTES de gravar; grava só com condição (id + valor lido), então uma edição concorrente nunca é sobrescrita;
// updated_at NÃO é enviado (a coluna não tem gatilho: fica como estava, sem simular edição do usuário). Idempotente: o que já está v2 com a chave atual
// é só conferido. Qualquer registro ilegível/desconhecido, erro de banco ou divergência de contagem interrompe. Sem `apply: true` nada é gravado.

export type SecretRow = { id: string; owner_kind: string; name: string; value_enc: string };

export interface RecryptStore {
  count(): Promise<number>;
  /** Linhas com id maior que `afterId`, em ordem crescente de id. */
  page(afterId: string | null, limit: number): Promise<SecretRow[]>;
  get(id: string): Promise<SecretRow | null>;
  /** UPDATE condicional (id E value_enc = expected). true = gravou exatamente uma linha; false = nenhuma (o valor mudou ou a linha sumiu). */
  swap(id: string, expected: string, next: string): Promise<boolean>;
}

export class StoreError extends Error {
  code: string | null; // (sem "parameter property": o script roda em Node puro, que só remove tipos)
  constructor(code: string | null = null) { super("erro de banco"); this.name = "StoreError"; this.code = code; }
}

export type FailureReason = "ilegivel" | "formato_desconhecido" | "validacao" | "mudou_durante" | "erro_de_banco";
export type Failure = { id: string | null; categoria: string | null; motivo: FailureReason; codigo?: string | null };

export type Report = {
  modo: "dry-run" | "apply";
  total_inicial: number;
  vistos: number;
  ja_atuais: number;
  /** dry-run: quantos seriam recifrados. apply: quantos foram gravados. */
  recifrados: number;
  /** gravação recusada porque outra escrita mudou a linha no meio; a linha de quem escreveu foi preservada. */
  conflitos: number;
  removidos_durante: number;
  /** apply: linhas que ainda não estão em v2 com a chave atual depois da conferência final. */
  pendentes: number | null;
  divergencia_contagem: boolean;
  falhas: Failure[];
  ok: boolean;
};

export type Deps = { encrypt: (plain: string) => string; decrypt: (sealed: string) => string | null; currentKeyId: () => string };
const REAL: Deps = { encrypt, decrypt, currentKeyId };

export type Options = { apply?: boolean; batchSize?: number; log?: (line: string) => void };

const V1 = /^v1\.[^.]+\.[^.]+\.[^.]+$/;
const V2 = /^v2\.([0-9a-f]{12})\.[^.]+\.[^.]+\.[^.]+$/;
const categoria = (r: SecretRow) => `${r.owner_kind}/${r.name}`;

type Plan = { kind: "atual" } | { kind: "recifrar"; next: string } | { kind: "falha"; motivo: FailureReason };

function plan(row: SecretRow, kid: string, deps: Deps): Plan {
  const v2 = V2.exec(row.value_enc);
  if (!v2 && !V1.test(row.value_enc)) return { kind: "falha", motivo: "formato_desconhecido" }; // vazio, v3, malformado
  let plain: string | null;
  try {
    plain = deps.decrypt(row.value_enc);
  } catch (e) {
    if (e instanceof UndecryptableSecretError) return { kind: "falha", motivo: "ilegivel" };
    throw e; // configuração da NAYA_SECRET: não é problema do registro
  }
  if (plain === null) return { kind: "falha", motivo: "ilegivel" };
  if (v2 && v2[1] === kid) return { kind: "atual" }; // já na chave atual e abre
  const next = deps.encrypt(plain);
  let back: string | null = null;
  try { back = deps.decrypt(next); } catch { /* cai na validação abaixo */ }
  if (!next.startsWith(`v2.${kid}.`) || next === row.value_enc || back !== plain) return { kind: "falha", motivo: "validacao" };
  return { kind: "recifrar", next };
}

export async function recifrarSegredos(store: RecryptStore, opts: Options = {}, deps: Deps = REAL): Promise<Report> {
  const apply = opts.apply === true; // padrão: dry-run
  const batch = Math.min(Math.max(Math.trunc(opts.batchSize ?? 25), 1), 100);
  const log = opts.log ?? (() => undefined);
  const kid = deps.currentKeyId(); // lança se a NAYA_SECRET atual faltar ou estiver inválida: nada começa
  const rep: Report = { modo: apply ? "apply" : "dry-run", total_inicial: 0, vistos: 0, ja_atuais: 0, recifrados: 0, conflitos: 0, removidos_durante: 0, pendentes: null, divergencia_contagem: false, falhas: [], ok: false };
  const fail = (row: SecretRow | null, motivo: FailureReason, codigo?: string | null) => {
    rep.falhas.push({ id: row?.id ?? null, categoria: row ? categoria(row) : null, motivo, ...(codigo ? { codigo } : {}) });
    log(`FALHA id=${row?.id ?? "-"} categoria=${row ? categoria(row) : "-"} motivo=${motivo}${codigo ? ` codigo=${codigo}` : ""}`);
  };
  const finish = () => { rep.ok = rep.falhas.length === 0 && !rep.divergencia_contagem && (rep.pendentes === null || rep.pendentes === 0); log(`fim modo=${rep.modo} ok=${rep.ok}`); return rep; };

  try {
    rep.total_inicial = await store.count();
    log(`modo=${rep.modo} total=${rep.total_inicial} lote=${batch}`);
    let after: string | null = null;
    for (;;) {
      const rows = await store.page(after, batch);
      if (!rows.length) break;
      for (const row of rows) {
        after = row.id;
        rep.vistos++;
        let p = plan(row, kid, deps);
        if (p.kind === "falha") { fail(row, p.motivo); return finish(); }
        if (p.kind === "atual") { rep.ja_atuais++; continue; }
        if (!apply) { rep.recifrados++; continue; }
        let wrote = await store.swap(row.id, row.value_enc, p.next);
        if (!wrote) {
          // Mudou entre a leitura e a gravação. Relê UMA vez e reavalia; nunca sobrescreve a versão de quem escreveu no meio.
          const fresh = await store.get(row.id);
          if (!fresh) { rep.removidos_durante++; continue; }
          p = plan(fresh, kid, deps);
          if (p.kind === "falha") { fail(fresh, p.motivo); return finish(); }
          if (p.kind === "atual") { rep.conflitos++; continue; }
          wrote = await store.swap(fresh.id, fresh.value_enc, p.next);
          if (!wrote) { fail(fresh, "mudou_durante"); return finish(); }
          rep.conflitos++;
        }
        rep.recifrados++;
      }
      log(`lote processado vistos=${rep.vistos} ja_atuais=${rep.ja_atuais} recifrados=${rep.recifrados} conflitos=${rep.conflitos}`);
    }
    // Reconciliação: o que foi visto tem de ser o que existia no começo e no fim.
    const totalFinal = await store.count();
    rep.divergencia_contagem = rep.vistos + rep.removidos_durante !== rep.total_inicial || totalFinal !== rep.total_inicial;
    if (rep.divergencia_contagem) log(`DIVERGENCIA de contagem inicial=${rep.total_inicial} vistos=${rep.vistos} removidos=${rep.removidos_durante} final=${totalFinal}`);
    if (apply) {
      // Conferência final: tudo em v2 com a chave atual e abrindo.
      rep.pendentes = 0;
      let cursor: string | null = null;
      for (;;) {
        const rows = await store.page(cursor, batch);
        if (!rows.length) break;
        for (const row of rows) {
          cursor = row.id;
          const p = plan(row, kid, deps);
          if (p.kind !== "atual") { rep.pendentes++; if (p.kind === "falha") fail(row, p.motivo); }
        }
      }
      log(`conferencia final pendentes=${rep.pendentes}`);
    }
    return finish();
  } catch (e) {
    if (e instanceof StoreError) { fail(null, "erro_de_banco", e.code); return finish(); }
    throw e; // erro de configuração (NAYA_SECRET) ou bug: o script mostra só o nome do erro
  }
}

// Argumentos do script. Sem --apply é dry-run. --apply exige CONFIRMO_RECIFRAR=sim (mesmo cuidado do restaurar-backup.sh).
export function parseArgs(argv: string[], env: Record<string, string | undefined>): { apply: boolean; batchSize: number } | { error: string } {
  let apply = false, batchSize = 25;
  for (const a of argv) {
    if (a === "--apply") apply = true;
    else if (a.startsWith("--batch=")) {
      const n = Number(a.slice(8));
      if (!Number.isInteger(n) || n < 1 || n > 100) return { error: "--batch deve ser um inteiro de 1 a 100" };
      batchSize = n;
    } else return { error: `argumento desconhecido: ${a.startsWith("--") ? a.split("=")[0] : "(valor)"}` };
  }
  if (apply && env.CONFIRMO_RECIFRAR !== "sim") return { error: "--apply grava no banco: defina CONFIRMO_RECIFRAR=sim para confirmar" };
  return { apply, batchSize };
}
