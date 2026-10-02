import { timingSafeEqual } from "node:crypto";
import { cleanupArtPhotos } from "@/lib/art-photos";
import { createAdminClient } from "@/lib/supabase/admin";

// Limpeza diária das fotos do criador de artes que nenhuma arte nem modelo usa há mais de 60 dias (migration
// 20261122000001). Mesmo CRON_SECRET dos outros agendamentos. "?dry=1" só lista o que seria apagado.
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !same(got, secret)) return new Response(null, { status: 401 });
  const dryRun = new URL(request.url).searchParams.get("dry") === "1";
  const result = await cleanupArtPhotos(createAdminClient(), { dryRun });
  return Response.json(result);
}
