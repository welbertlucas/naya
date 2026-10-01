import { timingSafeEqual } from "node:crypto";
import { processDueDailySummaries } from "@/lib/daily-summary-sender";

// Gatilho do resumo diário por e-mail: o pg_cron/pg_net do Supabase chama esta rota a cada hora cheia (migration
// 20261108000001). Mesmo CRON_SECRET do agendador de automações (decisão aprovada) — mesma checagem de sempre.
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !same(got, secret)) return new Response(null, { status: 401 });
  const result = await processDueDailySummaries();
  return Response.json(result);
}
