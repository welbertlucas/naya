import "server-only";
import { newCode, portalLink, referralLink, rewardText } from "@/lib/referrals";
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
  { key: "link_indicacao", label: "Link de indicação do contato (Campanhas → Indicações)", example: "https://…/indicacao/CARLA7K2Q" },
  { key: "recompensa", label: "Recompensa de quem indica", example: "10% de desconto" },
  { key: "presente_amigo", label: "Presente de quem é indicado", example: "Avaliação de pele grátis" },
  { key: "painel_indicacao", label: "Painel do indicador (acompanha indicações e prêmios)", example: "https://…/minhas-indicacoes/abc" },
];

const EMPTY_IF_MISSING = new Set(["link_indicacao", "recompensa", "presente_amigo", "painel_indicacao"]);

export type Vars = Record<string, string>;

export function renderTemplate(body: string, vars: Vars) {
  return body.replace(/\{([a-z_]+)\}/g, (whole, key: string) => vars[key] ?? (EMPTY_IF_MISSING.has(key) ? "" : whole));
}

export const exampleVars = Object.fromEntries(VARIABLES.map((v) => [v.key, v.example])) as Vars;

const TZ = "America/Sao_Paulo";
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Valores de cada cliente (lidos com a chave do servidor: quem chama já conferiu o acesso).
export async function contactVars(clientId: string, contactIds: string[], opts: { referral?: boolean } = {}) {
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
  if (opts.referral) await referralVars(clientId, map);
  return map;
}

// Link de indicação de cada contato (cria o código no programa ativo, se ainda não tiver) e as recompensas.
async function referralVars(clientId: string, map: Map<string, Vars>) {
  const admin = createAdminClient();
  const { data: program } = await admin.from("referral_programs").select("*, reward:offerings!referral_programs_reward_offering_id_fkey(name), friend:offerings!referral_programs_friend_reward_offering_id_fkey(name)")
    .eq("client_id", clientId).eq("active", true).order("created_at").limit(1).maybeSingle();
  if (!program) return;
  const ids = [...map.keys()];
  const { data: existing } = await admin.from("referrers").select("contact_id, code, portal_token").eq("program_id", program.id).in("contact_id", ids);
  const codes = new Map((existing ?? []).map((r) => [r.contact_id as string, r.code as string]));
  const tokens = new Map((existing ?? []).map((r) => [r.contact_id as string, r.portal_token as string]));
  for (const id of ids.filter((x) => !codes.has(x))) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const code = newCode(map.get(id)?.nome ?? null);
      const { data: row, error } = await admin.from("referrers").insert({ client_id: clientId, program_id: program.id, contact_id: id, code, invited_at: new Date().toISOString(), created_by_name: "Sistema" }).select("portal_token").single();
      if (!error) { codes.set(id, code); tokens.set(id, row.portal_token); break; }
    }
  }
  const reward = rewardText(program.reward_type, program.reward_value, (program.reward as { name: string } | null)?.name ?? null, program.reward_description);
  const gift = program.friend_reward_type ? rewardText(program.friend_reward_type, program.friend_reward_value, (program.friend as { name: string } | null)?.name ?? null, program.friend_reward_description) : "um atendimento especial";
  for (const [id, v] of map) {
    const code = codes.get(id);
    const token = tokens.get(id);
    Object.assign(v, { link_indicacao: code ? referralLink(code) : "", painel_indicacao: token ? portalLink(token) : "", recompensa: reward, presente_amigo: gift });
  }
}

// Agenda desligada (M7): variáveis e finalidades de modelo que só fazem sentido com um atendimento marcado.
export const AGENDA_VARIABLES = ["servico", "profissional", "data", "hora", "preco"];
export const AGENDA_PURPOSES = ["confirmacao", "lembrete", "pos_atendimento"];
export const variablesFor = (agendaOff: boolean) => (agendaOff ? VARIABLES.filter((v) => !AGENDA_VARIABLES.includes(v.key)) : VARIABLES);
export const templateNeedsAgenda = (t: { purpose?: string | null; body: string }) =>
  AGENDA_PURPOSES.includes(t.purpose ?? "") || AGENDA_VARIABLES.some((k) => t.body.includes(`{${k}}`));
