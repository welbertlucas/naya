// F30: recifra public.secrets (v1 -> v2, chave atual). PADRÃO: dry-run (não grava nada). Roda no computador do dono, com as variáveis abaixo.
// Uso (nada além de contagens, ids de linha e categorias é impresso; nunca valores cifrados, textos ou chaves):
//   dry-run:  node --conditions=react-server scripts/recifrar-segredos.mjs [--batch=25]
//   gravar:   CONFIRMO_RECIFRAR=sim node --conditions=react-server scripts/recifrar-segredos.mjs --apply [--batch=25]
// Ambiente: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, NAYA_SECRET (a NOVA, atual) e, se houver registros na chave antiga, NAYA_SECRET_PREVIOUS.
// NÃO rode sem a autorização do dono, backup restaurável validado e a chave antiga preservada (ver docs/BACKUP.md e a linha F30 do docs/FALTA.md).
// Interrompido por falha? Corrija a causa e rode de novo: o que já está em v2 com a chave atual só é conferido (idempotente).
import { register } from "node:module";
import { createClient } from "@supabase/supabase-js";

// Os módulos de src/ usam o atalho "@/..." que o Node puro não conhece: registra um resolvedor mínimo antes dos imports dinâmicos.
const SRC = new URL("../src/", import.meta.url).href;
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) { return next(s.startsWith("@/") ? ${JSON.stringify(SRC)} + s.slice(2) + ".ts" : s, c); }`), import.meta.url);
const { recifrarSegredos, parseArgs, StoreError } = await import("../src/lib/recifrar-segredos.ts");

const fail = (msg, code = 1) => { console.error(msg); process.exit(code); };
const args = parseArgs(process.argv.slice(2), process.env);
if ("error" in args) fail(args.error);
for (const v of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", "NAYA_SECRET"]) if (!process.env[v]) fail(`Falta a variável ${v}.`);

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
// Só o código do erro do banco vira texto (a mensagem pode trazer dados da linha).
const dbErr = (error) => new StoreError(typeof error?.code === "string" ? error.code : null);
const COLS = "id, owner_kind, name, value_enc";
const store = {
  async count() {
    const { count, error } = await db.from("secrets").select("id", { count: "exact", head: true });
    if (error || count === null) throw dbErr(error);
    return count;
  },
  async page(afterId, limit) {
    let q = db.from("secrets").select(COLS).order("id", { ascending: true }).limit(limit);
    if (afterId) q = q.gt("id", afterId);
    const { data, error } = await q;
    if (error) throw dbErr(error);
    return data ?? [];
  },
  async get(id) {
    const { data, error } = await db.from("secrets").select(COLS).eq("id", id).maybeSingle();
    if (error) throw dbErr(error);
    return data;
  },
  // Só value_enc: updated_at não é enviado (a coluna não tem gatilho), então fica como estava.
  async swap(id, expected, next) {
    const { data, error } = await db.from("secrets").update({ value_enc: next }).eq("id", id).eq("value_enc", expected).select("id");
    if (error) throw dbErr(error);
    return (data ?? []).length === 1;
  },
};

console.log(`Projeto: ${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0].slice(0, 8)}… | modo: ${args.apply ? "GRAVAR (--apply)" : "dry-run (nada é gravado)"}`);
try {
  const report = await recifrarSegredos(store, { apply: args.apply, batchSize: args.batchSize, log: (l) => console.log(l) });
  console.log(JSON.stringify(report));
  process.exit(report.ok ? 0 : 2);
} catch (e) {
  fail(`Erro de configuração ou interno (${e instanceof Error ? e.name : "desconhecido"}). Confira NAYA_SECRET e NAYA_SECRET_PREVIOUS; nada foi gravado depois do erro.`, 3);
}
