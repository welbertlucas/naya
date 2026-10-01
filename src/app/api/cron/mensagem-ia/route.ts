import { timingSafeEqual } from "node:crypto";
import { processDueMensagemIa } from "@/lib/mensagem-ia";

// Gatilho do consumidor da fila mensagem_ia: o pg_cron/pg_net do Supabase chama esta rota a cada 5 minutos
// (migration 20261110000001). Quem processa de verdade é processDueMensagemIa — esta rota só confere o segredo
// e delega. Mesmo padrão de /api/cron/automations e /api/cron/resumo-diario.
export const maxDuration = 60;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const got = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !same(got, secret)) return new Response(null, { status: 401 });
  const result = await processDueMensagemIa();
  return Response.json(result);
}
