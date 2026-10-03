import { validUnsubscribeToken } from "@/lib/email-unsubscribe";
import { createAdminClient } from "@/lib/supabase/admin";

// Descadastro em um clique (RFC 8058): o Gmail/Outlook fazem um POST aqui quando a pessoa usa "Cancelar inscrição".
// Só marca o descadastro de e-mail marketing; não mexe no "sair" do chat nem nas mensagens operacionais.
export async function POST(request: Request) {
  const url = new URL(request.url);
  const contactId = url.searchParams.get("c") ?? "";
  if (!validUnsubscribeToken(contactId, url.searchParams.get("t"))) return new Response(null, { status: 400 });
  await createAdminClient().from("contacts").update({ email_opted_out_at: new Date().toISOString() }).eq("id", contactId).is("email_opted_out_at", null);
  return new Response(null, { status: 200 });
}
