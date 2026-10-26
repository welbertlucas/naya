import { MAX_BODY } from "@/lib/integration-events";
import { supabaseStore } from "@/lib/integration-events-data";
import { receiveEvent } from "@/lib/integration-receive";
import { createAdminClient } from "@/lib/supabase/admin";

// Gatilho por webhook (docs/DESENHO_GATILHO_WEBHOOK.md), fatia 1: o sistema do cliente avisa a Naya. Só RECEBE e REGISTRA; nenhuma mensagem sai daqui.
// Autenticação: assinatura HMAC-SHA256 de `${data}.${corpo}` com a chave da integração (cabeçalhos X-Naya-Assinatura e X-Naya-Data). A empresa vem da integração, nunca do corpo.
export const maxDuration = 30;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return new Response(null, { status: 413 });
  const rawBody = await request.text();
  const r = await receiveEvent(supabaseStore(createAdminClient()), {
    endpointId: id, rawBody, signature: request.headers.get("x-naya-assinatura"), timestamp: request.headers.get("x-naya-data"), now: new Date(),
  });
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
