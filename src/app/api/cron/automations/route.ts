import { timingSafeEqual } from "node:crypto";
import { processDueAutomations } from "@/lib/automations";

// Gatilho do agendador de tarefas: o pg_cron/pg_net do Supabase chama esta rota a cada 5 minutos (migration
// 20261031000001). Quem processa de verdade é processDueAutomations — esta rota só confere o segredo e delega.
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !same(got, secret)) return new Response(null, { status: 401 });
  const result = await processDueAutomations();
  return Response.json(result);
}
