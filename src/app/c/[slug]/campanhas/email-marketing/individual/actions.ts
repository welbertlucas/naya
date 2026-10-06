"use server";

import { revalidatePath } from "next/cache";
import { sendIndividualEmail, sendTestEmail } from "@/lib/email-individual";
import { createClient } from "@/lib/supabase/server";

// Envio individual de E-mail Marketing. A empresa vem do slug conferido na sessão; o contato é lido pela sessão (RLS) e o
// e-mail do destinatário é lido de novo no servidor (nunca do formulário). Permissão "automacoes", a mesma do E-mail Marketing.
export type IndividualState = { ok: boolean; message: string } | null;
const str = (form: FormData, key: string, max: number) => String(form.get(key) ?? "").slice(0, max);

export async function sendIndividual(_prev: IndividualState, form: FormData): Promise<IndividualState> {
  const supabase = await createClient();
  const slug = str(form, "slug", 80);
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) return { ok: false, message: "Empresa não encontrada ou sem acesso." };
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "automacoes" });
  if (!allowed) return { ok: false, message: "O seu perfil não tem acesso ao E-mail Marketing." };
  const contactId = str(form, "contact_id", 40);
  const { data: contact } = await supabase.from("contacts").select("id").eq("id", contactId).eq("client_id", client.id).maybeSingle();
  if (!contact) return { ok: false, message: "Contato não encontrado." };
  const [{ data: name }, { data: auth }] = await Promise.all([supabase.rpc("my_name", { target: client.id }), supabase.auth.getUser()]);
  const templateId = str(form, "template_id", 40);
  const result = await sendIndividualEmail({
    clientId: client.id, contactId: contact.id, templateId: templateId || null, subject: str(form, "subject", 400), body: str(form, "body", 6000),
    requestId: str(form, "request_id", 40), user: { id: auth.user?.id ?? null, name: (name as string | null) ?? "Equipe" },
  });
  if (!result.ok) return { ok: false, message: result.error };
  revalidatePath(`/c/${slug}/contatos/${contact.id}`);
  return { ok: true, message: "E-mail enviado." };
}

// "Enviar teste": o e-mail só vai para o endereço digitado. O contato de referência (opcional) só empresta os dados das variáveis.
export async function sendTest(_prev: IndividualState, form: FormData): Promise<IndividualState> {
  const supabase = await createClient();
  const slug = str(form, "slug", 80);
  const { data: client } = await supabase.from("clients").select("id, slug").eq("slug", slug).maybeSingle();
  if (!client) return { ok: false, message: "Empresa não encontrada ou sem acesso." };
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "automacoes" });
  if (!allowed) return { ok: false, message: "O seu perfil não tem acesso ao E-mail Marketing." };
  const reference = str(form, "reference_id", 40);
  if (reference) {
    const { data: c } = await supabase.from("contacts").select("id").eq("id", reference).eq("client_id", client.id).maybeSingle();
    if (!c) return { ok: false, message: "Contato de referência não encontrado." };
  }
  const [{ data: name }, { data: auth }] = await Promise.all([supabase.rpc("my_name", { target: client.id }), supabase.auth.getUser()]);
  const result = await sendTestEmail({
    clientId: client.id, to: str(form, "to", 300), referenceContactId: reference || null, templateId: str(form, "template_id", 40) || null,
    subject: str(form, "subject", 400), body: str(form, "body", 6000), buttonLabel: str(form, "button_label", 200), buttonUrl: str(form, "button_url", 600),
    requestId: str(form, "request_id", 40), user: { id: auth.user?.id ?? null, name: (name as string | null) ?? "Equipe" },
  });
  return result.ok ? { ok: true, message: "E-mail de teste enviado." } : { ok: false, message: result.error };
}
