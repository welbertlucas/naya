import "server-only";
import { resolveContact } from "@/lib/contact-resolve";
import { hasRealName, leadSettings, resolveEmailRequestText, startedByUs, withTags } from "@/lib/lead-rules";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

// Mesmo cliente com dois cadastros, quando o sistema percebe sozinho (ex.: falou pelo site e depois deu o WhatsApp de um cliente já conhecido).
// Usa a mesma fusão segura da tela "Mesclar contatos" (função do banco): move TODAS as relações, confere que nada ficou para trás e registra.
// Devolve false (sem mexer em nada) quando o cadastro antigo tem histórico protegido (ex.: respostas e aceites de questionário): fusão automática
// nunca arquiva nem apaga esse cadastro — só a equipe, na tela de mesclar, decide.
export async function mergeContact(db: Admin, clientId: string, from: string, into: string): Promise<boolean> {
  if (from === into) return true;
  const { data: protectedHistory } = await db.rpc("contact_has_protected_history", { contact: from });
  if (protectedHistory !== false) return false;
  const { data, error } = await db.rpc("merge_contacts_core", { survivor: into, dup: from, by_name: "Naya (automático)", choices: {} });
  return !error && !!data;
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
    // Mesma regra de identidade do resto do sistema: só olha telefone/e-mail novos; outro cadastro com o mesmo dado = mesma pessoa.
    const r = await resolveContact(db, clientId, { phone: got.phone && !p.phone ? got.phone : null, email: got.email && !p.email ? got.email : null }, { origin: "ia", dryRun: true });
    const known = r.matches.find((m) => m.strength === "forte" && m.candidate.id !== p.id)?.candidate.id;
    if (known) {
      if (await mergeContact(db, clientId, p.id, known)) {
        const merged = await loadPerson(db, clientId, known);
        if (merged) p = { ...merged, tags: [...new Set([...merged.tags, ...p.tags])], name: hasRealName(merged.name) ? merged.name : p.name };
      } else got = { ...got, phone: null, email: null }; // cadastro preservado: o telefone e o e-mail continuam no outro cadastro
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

// Texto personalizado do pedido de e-mail (Configurações → Conversas). Consulta separada e tolerante: se a coluna ainda não existir no banco ou o texto estiver vazio, vale o padrão.
export async function loadEmailRequestText(db: Admin, clientId: string) {
  const { data } = await db.from("client_settings").select("lead_email_message").eq("client_id", clientId).maybeSingle();
  return resolveEmailRequestText((data as { lead_email_message?: string | null } | null)?.lead_email_message);
}

// A primeira mensagem da conversa foi nossa? (a lista de mensagens do atendimento só carrega as últimas 13, por isso a consulta própria)
export async function conversationStartedByUs(db: Admin, conversationId: string) {
  const { data } = await db.from("messages").select("direction").eq("conversation_id", conversationId).order("created_at", { ascending: true }).limit(1).maybeSingle();
  return startedByUs(data as { direction?: string } | null);
}

// Quantas vezes a Naya já pediu este dado nesta conversa (pede uma vez; se não entender, mais uma; depois disso, desiste).
export async function askedTimes(db: Admin, conversationId: string, ask: "nome" | "telefone" | "email") {
  const { count } = await db.from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId).eq("direction", "out").eq("payload->>ask", ask);
  return count ?? 0;
}
