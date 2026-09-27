import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// Variáveis dos modelos de mensagem (portado do Motriz). A equipe escreve {primeiro_nome}, {servico}... e o sistema
// preenche com os dados de cada cliente na hora de enviar.

export const VARIABLES: { key: string; label: string; example: string }[] = [
  { key: "primeiro_nome", label: "Primeiro nome do cliente", example: "Carla" },
  { key: "nome", label: "Nome completo do cliente", example: "Carla Mendes" },
  { key: "empresa", label: "Nome da empresa", example: "Studio Exemplo" },
  { key: "cidade", label: "Cidade da empresa", example: "São Paulo" },
  { key: "servico", label: "Serviço do próximo (ou último) atendimento", example: "Limpeza de pele" },
  { key: "profissional", label: "Profissional", example: "Ana" },
  { key: "data", label: "Data do atendimento", example: "03/11" },
  { key: "hora", label: "Hora do atendimento", example: "10:00" },
  { key: "preco", label: "Preço do serviço", example: "R$ 180,00" },
  { key: "atendente", label: "Atendente responsável", example: "Juliana (recepção)" },
  { key: "assistente", label: "Nome da atendente virtual", example: "Naya" },
];

export type Vars = Record<string, string>;

export function renderTemplate(body: string, vars: Vars) {
  return body.replace(/\{([a-z_]+)\}/g, (whole, key: string) => vars[key] ?? whole);
}

export const exampleVars = Object.fromEntries(VARIABLES.map((v) => [v.key, v.example])) as Vars;

const TZ = "America/Sao_Paulo";
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Valores de cada cliente (lidos com a chave do servidor: quem chama já conferiu o acesso).
export async function contactVars(clientId: string, contactIds: string[]) {
  const admin = createAdminClient();
  const now = new Date().toISOString();
  const [{ data: client }, { data: settings }, { data: contacts }, { data: appts }] = await Promise.all([
    admin.from("clients").select("name, city").eq("id", clientId).single(),
    admin.from("client_settings").select("assistant_name").eq("client_id", clientId).maybeSingle(),
    admin.from("contacts").select("id, name, assigned_to").eq("client_id", clientId).in("id", contactIds),
    admin
      .from("appointments")
      .select("contact_id, starts_at, price, status, professionals:professionals!appointments_professional_id_fkey(name), offerings:offerings!appointments_offering_id_fkey(name, price)")
      .eq("client_id", clientId)
      .in("contact_id", contactIds)
      .neq("status", "cancelado")
      .order("starts_at", { ascending: false }),
  ]);

  const map = new Map<string, Vars>();
  for (const c of contacts ?? []) {
    const mine = (appts ?? []).filter((a) => a.contact_id === c.id);
    // Próximo atendimento; se não houver, o último.
    const next = [...mine].reverse().find((a) => a.starts_at >= now) ?? mine[0];
    const offering = next?.offerings as unknown as { name: string; price: number | null } | null;
    const price = next?.price ?? offering?.price;
    map.set(c.id, {
      primeiro_nome: (c.name ?? "").split(" ")[0] || "tudo bem",
      nome: c.name ?? "",
      empresa: client?.name ?? "",
      cidade: (client?.city ?? "").split(",")[0],
      servico: offering?.name ?? "seu atendimento",
      profissional: (next?.professionals as unknown as { name: string } | null)?.name ?? "nossa equipe",
      data: next ? new Date(next.starts_at).toLocaleDateString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit" }) : "",
      hora: next ? new Date(next.starts_at).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : "",
      preco: price ? brl(Number(price)) : "",
      atendente: c.assigned_to ?? "nossa equipe",
      assistente: settings?.assistant_name ?? "Naya",
    });
  }
  return map;
}
