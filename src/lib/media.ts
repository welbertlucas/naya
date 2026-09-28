// Imagens dos modelos do Radar e das respostas rápidas: pasta pública "midias", separada por empresa.
// O servidor só aceita um link que seja da pasta da própria empresa (nunca um link qualquer da internet).

export const MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MEDIA_MAX_BYTES = 5 * 1024 * 1024;

export const mediaBase = (supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "") =>
  `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/midias/`;

export function ownMediaUrl(url: unknown, clientId: string, supabaseUrl?: string): string | null {
  const u = String(url ?? "").trim();
  if (!u) return null;
  const prefix = `${mediaBase(supabaseUrl)}${clientId}/`;
  return u.startsWith(prefix) && /^[\w-]+\.(png|jpe?g|webp)$/.test(u.slice(prefix.length)) ? u : null;
}
