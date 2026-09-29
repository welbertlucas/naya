import "server-only";
import type { SiteLead } from "@/lib/channels/site";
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
  const current = await visitorContact(c, lead.visitor);
  const { data: byPhone } = await db.from("contacts").select("id").eq("client_id", c).eq("phone", lead.phone).maybeSingle();
  const { data: byEmail } = byPhone ? { data: null } : await db.from("contacts").select("id").eq("client_id", c).ilike("email", lead.email).limit(1).maybeSingle();
  const known = (byPhone?.id ?? byEmail?.id ?? null) as string | null;

  let contactId = known ?? current;
  if (current && known && current !== known) {
    // O visitante já tinha conversado sem cadastro: tudo dele passa para o cliente já conhecido.
    await Promise.all([
      db.from("contact_identities").update({ contact_id: known }).eq("client_id", c).eq("contact_id", current),
      db.from("conversations").update({ contact_id: known }).eq("client_id", c).eq("contact_id", current),
      db.from("contact_memory").update({ contact_id: known }).eq("client_id", c).eq("contact_id", current),
    ]);
    await db.from("contacts").delete().eq("client_id", c).eq("id", current);
  }
  if (!contactId) {
    const { data: created } = await db.from("contacts").insert({ client_id: c, name: lead.name, phone: lead.phone, email: lead.email, source: "site", consent_at: now, consent_channel: "site" }).select("id").single();
    contactId = created!.id as string;
  } else {
    // Completa o que falta, sem apagar o que a equipe já cadastrou.
    const { data: row } = await db.from("contacts").select("name, phone, email").eq("id", contactId).single();
    const placeholder = !row?.name || row.name === "Visitante do site";
    await db.from("contacts").update({
      ...(placeholder ? { name: lead.name } : {}), ...(row?.phone ? {} : { phone: lead.phone }), ...(row?.email ? {} : { email: lead.email }),
      consent_at: now, consent_channel: "site",
    }).eq("id", contactId).eq("client_id", c);
  }
  if (!(await visitorContact(c, lead.visitor))) {
    await db.from("contact_identities").insert({ client_id: c, contact_id: contactId, channel_kind: "site", external_id: lead.visitor });
  }
  return contactId;
}
