import "server-only";
import type { ChannelAdapter, ChannelAuth } from "@/lib/channels/adapter";
import { createAdminClient } from "@/lib/supabase/admin";

// Foto de perfil do cliente: baixada do canal e guardada no storage da Naya (pasta privada fotos-contatos/<empresa>/<contato>.jpg).
// A Naya só pergunta ao canal de novo depois de PHOTO_REFRESH_DAYS (a pessoa pode ter trocado a foto) e nunca atrasa a resposta.
export const PHOTO_REFRESH_DAYS = 7;
const MAX_BYTES = 1048576; // o limite do bucket

export function photoDue(checkedAt: string | null | undefined, now: Date): boolean {
  if (!checkedAt) return true;
  const t = Date.parse(checkedAt);
  return Number.isNaN(t) || now.getTime() - t >= PHOTO_REFRESH_DAYS * 86400000;
}

// Atualiza a foto se estiver na hora. Qualquer falha é silenciosa (a conversa nunca depende da foto): só marca a checagem.
export async function refreshContactPhoto(
  db: ReturnType<typeof createAdminClient>, clientId: string, contactId: string, adapter: ChannelAdapter, auth: ChannelAuth, externalUserId: string,
): Promise<void> {
  if (!adapter.profilePhoto) return;
  const { data: row } = await db.from("contacts").select("photo_checked_at").eq("id", contactId).eq("client_id", clientId).maybeSingle();
  if (!row || !photoDue(row.photo_checked_at as string | null, new Date())) return;
  const patch: Record<string, unknown> = { photo_checked_at: new Date().toISOString() };
  try {
    const photo = await adapter.profilePhoto(auth, externalUserId);
    if (photo && photo.data.byteLength > 0 && photo.data.byteLength <= MAX_BYTES) {
      const path = `${clientId}/${contactId}.jpg`;
      const { error } = await db.storage.from("fotos-contatos").upload(path, photo.data, { contentType: "image/jpeg", upsert: true });
      if (!error) patch.photo_path = path;
    }
  } catch { /* sem foto: segue */ }
  await db.from("contacts").update(patch).eq("id", contactId).eq("client_id", clientId);
}
