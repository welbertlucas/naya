import type { SupabaseClient } from "@supabase/supabase-js";

// Fotos enviadas no criador de artes (bucket "artes", pasta <empresa>/<arquivo>). A arte em si não é guardada como
// imagem (é desenhada na hora); o que ocupa espaço são as fotos. Foto que nenhuma arte nem modelo usa há mais de
// ORPHAN_DELETE_DAYS dias é apagada pela rota /api/cron/limpeza-fotos. O painel avisa ORPHAN_WARN_DAYS dias depois do envio.
export const ORPHAN_DELETE_DAYS = 60;
export const ORPHAN_WARN_DAYS = 53; // ~7 dias antes de apagar

export type PhotoFile = { path: string; createdAt: string };

const DAY = 86_400_000;

// Puro (testável): as fotos com mais de minAgeDays que nenhuma referência usa.
export function pickOrphans(files: PhotoFile[], refs: string[], now: number, minAgeDays: number) {
  const used = (path: string) => refs.some((r) => r === path || r.endsWith(`/${path}`));
  return files.filter((f) => now - Date.parse(f.createdAt) >= minAgeDays * DAY && !used(f.path));
}

// Fotos de uma empresa: lista a pasta e as referências (artes e modelos). Funciona com o cliente da pessoa (RLS) ou o admin.
export async function listClientPhotos(db: SupabaseClient, clientId: string) {
  const files: PhotoFile[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.storage.from("artes").list(clientId, { limit: 1000, offset });
    if (error) throw new Error(`Listagem das fotos falhou: ${error.message}`);
    for (const f of data ?? []) if (f.id && f.name && !f.name.startsWith(".")) files.push({ path: `${clientId}/${f.name}`, createdAt: f.created_at ?? new Date().toISOString() });
    if ((data ?? []).length < 1000) break;
  }
  return files;
}
export async function photoRefs(db: SupabaseClient, clientId: string) {
  const [arts, templates] = await Promise.all([
    db.from("content_arts").select("content").eq("client_id", clientId),
    db.from("art_templates").select("content").eq("client_id", clientId),
  ]);
  if (arts.error || templates.error) throw new Error("Leitura das artes e modelos falhou");
  return [...(arts.data ?? []), ...(templates.data ?? [])].map((r) => (r.content as { photo?: unknown } | null)?.photo).filter((p): p is string => typeof p === "string" && !!p);
}

// Fotos sem uso prestes a serem apagadas (para o aviso no painel).
export async function expiringPhotos(db: SupabaseClient, clientId: string) {
  const [files, refs] = await Promise.all([listClientPhotos(db, clientId), photoRefs(db, clientId)]);
  return pickOrphans(files, refs, Date.now(), ORPHAN_WARN_DAYS);
}

// Limpeza geral (service_role): confere as referências de novo logo antes de apagar, para não perder foto recém-usada.
// minAgeDays e onlyFolders existem só para teste em pasta isolada; a rota usa os padrões.
export async function cleanupArtPhotos(db: SupabaseClient, opts: { dryRun?: boolean; minAgeDays?: number; onlyFolders?: string[] } = {}) {
  const minAge = opts.minAgeDays ?? ORPHAN_DELETE_DAYS;
  const { data: root, error } = await db.storage.from("artes").list("", { limit: 1000 });
  if (error) throw new Error(`Listagem do bucket falhou: ${error.message}`);
  const folders = (root ?? []).filter((f) => !f.id && f.name).map((f) => f.name).filter((n) => !opts.onlyFolders || opts.onlyFolders.includes(n));
  let scanned = 0, removed = 0;
  const paths: string[] = [];
  for (const clientId of folders) {
    if (!/^[0-9a-f-]{36}$/i.test(clientId)) continue; // só pastas de empresa
    const files = await listClientPhotos(db, clientId);
    scanned += files.length;
    const candidates = pickOrphans(files, await photoRefs(db, clientId), Date.now(), minAge);
    if (!candidates.length) continue;
    // Segunda conferência, só dos candidatos, imediatamente antes de apagar.
    const sure = pickOrphans(candidates, await photoRefs(db, clientId), Date.now(), minAge).map((f) => f.path);
    paths.push(...sure);
    if (!opts.dryRun && sure.length) {
      const { error: rmError } = await db.storage.from("artes").remove(sure);
      if (rmError) throw new Error(`Remoção falhou: ${rmError.message}`);
      removed += sure.length;
    }
  }
  return { scanned, orphans: paths.length, removed, dryRun: !!opts.dryRun, paths: opts.dryRun ? paths : undefined };
}
