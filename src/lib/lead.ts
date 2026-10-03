import "server-only";
import { hasRealName, leadSettings, withTags } from "@/lib/lead-rules";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

// Mesmo cliente com dois cadastros (ex.: falou pelo site e depois deu o WhatsApp de um cliente já conhecido):
// tudo do cadastro "from" passa para "into" e o "from" é apagado.
// Devolve false (sem mexer em nada) quando o cadastro antigo tem histórico protegido (ex.: respostas e aceites de questionário): ele é preservado,
// com a evidência, e os dois cadastros continuam existindo até a central de retenção e direitos do titular tratar o caso.
export async function mergeContact(db: Admin, clientId: string, from: string, into: string): Promise<boolean> {
  if (from === into) return true;
  const { data: protectedHistory } = await db.rpc("contact_has_protected_history", { contact: from });
  if (protectedHistory === true) return false;
  await Promise.all([
    db.from("contact_identities").update({ contact_id: into }).eq("client_id", clientId).eq("contact_id", from),
    db.from("conversations").update({ contact_id: into }).eq("client_id", clientId).eq("contact_id", from),
    db.from("contact_memory").update({ contact_id: into }).eq("client_id", clientId).eq("contact_id", from),
  ]);
  const { error } = await db.from("contacts").delete().eq("client_id", clientId).eq("id", from);
  return !error; // se o banco recusar apagar, o cadastro antigo fica (nada some em silêncio)
}

export type Person = { id: string; name: string | null; phone: string | null; email: string | null; tags: string[] };

export async function loadPerson(db: Admin, clientId: string, contactId: string): Promise<Person | null> {
  const { data } = await db.from("contacts").select("id, name, phone, email, tags").eq("client_id", clientId).eq("id", contactId).maybeSingle();
  return data ? { ...data, tags: (data.tags as string[] | null) ?? [] } as Person : null;
}

// Grava o que o cliente disse na conversa, sem apagar o que a equipe já cadastrou.
// Telefone ou e-mail de outro contato da empresa = é a mesma pessoa: junta os dois e devolve o contato que ficou.
export async function saveLead(db: Admin, clientId: string, person: Person, got: { name?: string | null; phone?: string | null; email?: string | null; tags?: string[] }): Promise<Person> {
  let p = person;
  if ((got.phone && !p.phone) || (got.email && !p.email)) {
    const { data: byPhone } = got.phone && !p.phone ? await db.from("contacts").select("id").eq("client_id", clientId).eq("phone", got.phone).neq("id", p.id).maybeSingle() : { data: null };
    const { data: byEmail } = !byPhone && got.email && !p.email ? await db.from("contacts").select("id").eq("client_id", clientId).ilike("email", got.email).neq("id", p.id).limit(1).maybeSingle() : { data: null };
    const known = (byPhone?.id ?? byEmail?.id) as string | undefined;
    if (known) {
      if (await mergeContact(db, clientId, p.id, known)) {
        const merged = await loadPerson(db, clientId, known);
        if (merged) p = { ...merged, tags: [...new Set([...merged.tags, ...p.tags])], name: hasRealName(merged.name) ? merged.name : p.name };
      } else got = { ...got, phone: null, email: null }; // cadastro antigo preservado: o telefone e o e-mail continuam no outro cadastro
    }
  }
  const update: Record<string, unknown> = {};
  if (got.name && !hasRealName(p.name)) update.name = got.name;
  if (got.phone && !p.phone) update.phone = got.phone;
  if (got.email && !p.email) update.email = got.email;
  const tags = withTags(p.tags, got.tags ?? []);
  if (tags) update.tags = tags;
  if (!Object.keys(update).length) return p;
  const { error } = await db.from("contacts").update(update).eq("client_id", clientId).eq("id", p.id);
  if (error) {
    // Um dado repetido (outro contato pegou o mesmo e-mail ao mesmo tempo) não pode travar o atendimento: grava o resto.
    delete update.email;
    if (Object.keys(update).length) await db.from("contacts").update(update).eq("client_id", clientId).eq("id", p.id);
    return { ...p, ...(update as Partial<Person>) };
  }
  return { ...p, ...(update as Partial<Person>) };
}

// Quando pedir nome, telefone e e-mail (Configurações → Atendimento). Consulta separada: se a coluna ainda não
// existir no banco, vale o padrão e o atendimento não para.
export async function loadLeadSettings(db: Admin, clientId: string) {
  const { data } = await db.from("client_settings").select("lead_name_at, lead_phone_at, lead_email_enabled, lead_email_required").eq("client_id", clientId).maybeSingle();
  return leadSettings(data as { lead_name_at?: string; lead_phone_at?: string; lead_email_enabled?: boolean; lead_email_required?: boolean } | null);
}

// Quantas vezes a Naya já pediu este dado nesta conversa (pede uma vez; se não entender, mais uma; depois disso, desiste).
export async function askedTimes(db: Admin, conversationId: string, ask: "nome" | "telefone" | "email") {
  const { count } = await db.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId).eq("direction", "out").eq("payload->>ask", ask);
  return count ?? 0;
}
