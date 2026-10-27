import "server-only";
import { buildListView, DEFAULT_CHARGE_TEXT, type ItemRow } from "@/lib/dispatch-rules";
import { createAdminClient } from "@/lib/supabase/admin";

// Lista de cobrança (parte 2a): lê com a conexão do servidor, SEMPRE filtrando pela empresa. Quem chama já conferiu a permissão campanhas. O servidor lê também o que a pessoa
// pode não ter permissão de ver sozinha (domínios das integrações, conversas com a equipe), só para decidir quem fica de fora; a tela mostra apenas o resultado.
export async function loadChargeList(client: { id: string; name: string }, now = new Date()) {
  const db = createAdminClient();
  const [{ data: text, error: e1 }, { data: list }, { data: endpoints }] = await Promise.all([
    db.from("integration_message_texts").select("body, updated_at").eq("client_id", client.id).eq("event_type", "cobranca.falhou").maybeSingle(),
    db.from("dispatch_lists").select("id, created_at").eq("client_id", client.id).eq("kind", "cobranca").eq("status", "aberta").maybeSingle(),
    db.from("integration_endpoints").select("link_domains").eq("client_id", client.id),
  ]);
  if (e1) return { available: false as const };
  const body = (text?.body as string | undefined) ?? DEFAULT_CHARGE_TEXT;
  const domains = [...new Set((endpoints ?? []).flatMap((e) => (e.link_domains as string[]) ?? []))];

  let items: ItemRow[] = [];
  if (list) {
    const { data } = await db.from("dispatch_items").select("id, contact_id, status, reason, events_count, vars, updated_at, contact:contacts!dispatch_items_contact_id_fkey(name, phone, opted_out_at), event:integration_events!dispatch_items_event_id_fkey(payload)")
      .eq("client_id", client.id).eq("list_id", list.id).order("updated_at", { ascending: false }).limit(1000);
    items = (data ?? []) as unknown as ItemRow[];
  }
  const ids = items.map((i) => i.contact_id);
  const inService = new Set<string>();
  const lastSent = new Map<string, string>();
  if (ids.length) {
    const [{ data: conv }, { data: sent }] = await Promise.all([
      db.from("conversations").select("contact_id").eq("client_id", client.id).eq("status", "humano").in("contact_id", ids),
      db.from("dispatch_items").select("contact_id, sent_at").eq("client_id", client.id).in("contact_id", ids).not("sent_at", "is", null).order("sent_at", { ascending: false }),
    ]);
    for (const c of conv ?? []) inService.add(c.contact_id as string);
    for (const s of sent ?? []) if (!lastSent.has(s.contact_id as string)) lastSent.set(s.contact_id as string, s.sent_at as string);
  }
  // Avisos de cobrança que não viraram item: número ou e-mail sem contato na empresa (desde a abertura da lista, os 30 mais recentes).
  let unknown: { id: string; phone_tail: string | null; received_at: string }[] = [];
  if (list) {
    const { data } = await db.from("integration_events").select("id, contact_phone_tail, received_at").eq("client_id", client.id).eq("event_type", "cobranca.falhou").eq("is_test", false)
      .eq("status", "contato_desconhecido").gte("received_at", list.created_at as string).order("received_at", { ascending: false }).limit(30);
    unknown = (data ?? []).map((r) => ({ id: r.id as string, phone_tail: r.contact_phone_tail as string | null, received_at: r.received_at as string }));
  }
  const view = buildListView(items, { body, empresa: client.name, domains, inService, lastSent, now });
  return { available: true as const, body, saved: !!text, textUpdatedAt: (text?.updated_at as string | undefined) ?? null, domains, unknown, ...view };
}
