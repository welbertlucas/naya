"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { markAbandonedHandled } from "@/lib/inbound-failures-view";

// "Já tratei" numa mensagem que a Naya não conseguiu receber. Empresa e permissão saem da sessão; o id é só da linha.
export async function markHandled(form: FormData) {
  const slug = String(form.get("slug") ?? ""), id = String(form.get("id") ?? "");
  const client = await getClientBySlug(slug);
  const allowed = hasPerm(await myPerms(client.id), "conversas");
  const ok = allowed && /^[0-9a-f-]{36}$/i.test(id) && (await markAbandonedHandled(client.id, id));
  revalidatePath(`/c/${slug}`, "layout");
  redirect(`/c/${slug}/conversas/nao-recebidas?aviso=${encodeURIComponent(ok ? "Marcada como tratada." : "Não foi possível marcar (sem permissão ou já tratada).")}`);
}
