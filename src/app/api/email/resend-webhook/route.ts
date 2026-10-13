import { suppressionFromEvent, likeExact, verifySvixSignature } from "@/lib/resend-webhook";
import { createAdminClient } from "@/lib/supabase/admin";

// F20: o Resend avisa aqui quando um e-mail volta (bounce permanente) ou é marcado como spam. O endereço passa a valer como
// descadastrado (contacts.email_opted_out_at), em todas as empresas em que ele aparece. Não há tabela nova: reaproveita a
// coluna do descadastro de e-mail marketing. Autenticação = assinatura Svix (RESEND_WEBHOOK_SECRET); sem segredo, 503 (o Resend repete).
export const MAX_BODY = 64 * 1024;
const status = (code: number) => new Response(null, { status: code });

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return status(503);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return status(413);
  const body = await request.text();
  if (body.length > MAX_BODY) return status(413);

  const valid = verifySvixSignature({
    id: request.headers.get("svix-id"), timestamp: request.headers.get("svix-timestamp"), signature: request.headers.get("svix-signature"), body, secret,
  });
  if (!valid) return status(401);

  let event: unknown;
  try { event = JSON.parse(body); } catch { return status(400); }
  const suppression = suppressionFromEvent(event);
  if (!suppression) return status(200); // outro tipo de evento, ou bounce que não é permanente: nada a fazer

  const db = createAdminClient();
  const now = new Date().toISOString();
  for (const email of suppression.emails) {
    // Repetição é inofensiva: só marca quem ainda não está marcado (a data original é preservada).
    const { error } = await db.from("contacts").update({ email_opted_out_at: now }).ilike("email", likeExact(email)).is("email_opted_out_at", null);
    if (error) return status(500); // o Resend tenta de novo
  }
  return status(200);
}
