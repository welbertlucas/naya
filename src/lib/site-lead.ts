import "server-only";
import type { SiteLead } from "@/lib/channels/site";
import { resolveContact } from "@/lib/contact-resolve";
import { mergeContact } from "@/lib/lead";
import { createAdminClient } from "@/lib/supabase/admin";

// Chat do site com formulário antes: grava o lead e liga o visitante ao contato.
// Se o WhatsApp (ou o e-mail) já é de um cliente da empresa, é o mesmo contato: as conversas ficam juntas.
export type SiteChannel = { id: string; client_id: string; kind: string; status: string; active: boolean; external_id: string | null; settings: unknown };

export async function siteChannel(channelId: string): Promise<SiteChannel | null> {
  if (!/^[0-9a-f-]{36}$/.test(channelId)) return null;
  const { data } = await createAdminClient().from("channels").select("id, client_id, kind, status, active, external_id, settings").eq("id", channelId).eq("kind", "site").maybeSingle();
  return data && data.active && data.status === "conectado" ? data : null;
}
export const prechatOn = (c: { settings: unknown }) => !!(c.settings as { prechat?: boolean } | null)?.prechat;

export async function visitorContact(clientId: string, visitor: string) {
  const { data } = await createAdminClient().from("contact_identities").select("contact_id").eq("client_id", clientId).eq("channel_kind", "site").eq("external_id", visitor).maybeSingle();
  return (data?.contact_id as string | undefined) ?? null;
}

export async function registerLead(channel: SiteChannel, lead: SiteLead) {
  const db = createAdminClient();
  const c = channel.client_id;
  const now = new Date().toISOString();
  // Telefone, e-mail ou o próprio visitante já conhecido: reaproveita o cadastro (nunca cria repetido). Preenche só o que falta.
  const r = await resolveContact(db, c, { name: lead.name, phone: lead.phone, email: lead.email, channel: { kind: "site", id: lead.visitor }, source: "site", consent: { channel: "site" } }, { origin: "autocadastro", onStrong: "reutilizar" });
  if (!r.contact) throw new Error("não foi possível registrar o contato do site");
  const contactId = r.contact.id;
  if (!r.contact.isNew) {
    const { data: row } = await db.from("contacts").select("name").eq("id", contactId).single();
    const placeholder = !row?.name || row.name === "Visitante do site";
    await db.from("contacts").update({ ...(placeholder ? { name: lead.name } : {}), consent_at: now, consent_channel: "site" }).eq("id", contactId).eq("client_id", c);
  }
  // Havia outro cadastro forte (ex.: o visitante já tinha conversado sem cadastro): tudo dele passa para o principal, pela fusão segura.
  // Com histórico protegido a fusão automática não acontece; os dois ficam marcados para a equipe conferir.
  for (const o of r.others) await mergeContact(db, c, o.id, contactId);
  return contactId;
}
