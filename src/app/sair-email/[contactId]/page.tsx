import { revalidatePath } from "next/cache";
import { validUnsubscribeToken } from "@/lib/email-unsubscribe";
import { createAdminClient } from "@/lib/supabase/admin";

// Página pública do descadastro de e-mail marketing (link assinado no rodapé). O link só MOSTRA a confirmação:
// descadastrar exige o clique no botão (leitores de e-mail que "abrem" links não descadastram ninguém por engano).
async function confirmUnsubscribe(form: FormData) {
  "use server";
  const contactId = String(form.get("c") ?? "");
  if (!validUnsubscribeToken(contactId, String(form.get("t") ?? ""))) return;
  await createAdminClient().from("contacts").update({ email_opted_out_at: new Date().toISOString() }).eq("id", contactId).is("email_opted_out_at", null);
  revalidatePath(`/sair-email/${contactId}`);
}

export default async function UnsubscribePage({ params, searchParams }: { params: Promise<{ contactId: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ contactId }, { t }] = await Promise.all([params, searchParams]);
  const valid = validUnsubscribeToken(contactId, t);
  const db = createAdminClient();
  const { data: contact } = valid ? await db.from("contacts").select("email_opted_out_at, client_id").eq("id", contactId).maybeSingle() : { data: null };
  const { data: client } = contact ? await db.from("clients").select("name").eq("id", contact.client_id).maybeSingle() : { data: null };
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6 py-12 text-center">
      {!contact ? (
        <>
          <h1 className="text-xl font-semibold">Link inválido</h1>
          <p className="text-sm text-muted">Este link de descadastro não é válido. Se quiser deixar de receber os e-mails, responda a um deles pedindo o descadastro.</p>
        </>
      ) : contact.email_opted_out_at ? (
        <>
          <h1 className="text-xl font-semibold">Pronto, você foi descadastrado</h1>
          <p className="text-sm text-muted">Você não vai mais receber e-mails de marketing{client?.name ? ` de ${client.name}` : ""}. Avisos sobre seus atendimentos, como lembretes de horário, continuam normalmente.</p>
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold">Deixar de receber e-mails?</h1>
          <p className="text-sm text-muted">Você deixa de receber os e-mails de marketing{client?.name ? ` de ${client.name}` : ""}. Avisos sobre seus atendimentos continuam normalmente.</p>
          <form action={confirmUnsubscribe} className="flex justify-center">
            <input type="hidden" name="c" value={contactId} />
            <input type="hidden" name="t" value={t} />
            <button className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90">Sim, deixar de receber</button>
          </form>
        </>
      )}
    </main>
  );
}
