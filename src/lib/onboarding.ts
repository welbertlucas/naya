import "server-only";
import type { Client } from "@/lib/data";
import { toBrand } from "@/lib/brand-kit";
import { brainMaturity } from "@/lib/metrics";
import { createClient } from "@/lib/supabase/server";
import { isModuleOff } from "@/lib/module-access-data";

// Primeiros passos (como no Motriz): o que falta configurar para a Naya trabalhar por completo.
export type Step = { key: string; title: string; text: string; done: boolean; href: string; soon?: boolean };

export async function getOnboarding(client: Client) {
  const supabase = await createClient();
  const [agendaOff, marketingOff, satisfacaoOff] = await Promise.all([
    isModuleOff(client.id, "agenda", "ui:onboarding"),
    isModuleOff(client.id, "marketing", "ui:onboarding"),
    isModuleOff(client.id, "satisfacao", "ui:onboarding"),
  ]);
  const count = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;
  const [m, offerings, professionals, emails, members, { data: s }, { data: ai }, connected, { data: kit }] = await Promise.all([
    brainMaturity(client.id),
    count(supabase.from("offerings").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("active", true)),
    count(supabase.from("professionals").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("active", true)),
    count(supabase.from("notification_targets").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("kind", "email")),
    count(supabase.from("members").select("id", { count: "exact", head: true }).eq("client_id", client.id)),
    supabase.from("client_settings").select("google_review_url, booking_enabled, updated_at").eq("client_id", client.id).maybeSingle(),
    supabase.from("ai_settings").select("chat_provider").eq("client_id", client.id).maybeSingle(),
    count(supabase.from("channels").select("id", { count: "exact", head: true }).eq("client_id", client.id).eq("status", "conectado").neq("kind", "simulado")),
    supabase.from("brand_kits").select("*").eq("client_id", client.id).maybeSingle(),
  ]);
  const b = `/c/${client.slug}`;
  const steps: Step[] = [
    { key: "empresa", title: "Dados da empresa", text: "CNPJ, endereço (pelo CEP), telefone e e-mail. A Naya informa endereço e contatos aos clientes.", done: !!(client.cep && client.phone && client.city), href: `${b}/configuracoes` },
    { key: "servicos", title: "Serviços e preços", text: "Pelo menos 3 serviços com preço e duração, para a Naya responder e agendar.", done: offerings >= 3, href: `${b}/configuracoes/cadastros` },
    { key: "profissionais", title: "Profissionais", text: "Quem atende, para a agenda oferecer horários de cada um.", done: professionals > 0, href: `${b}/configuracoes/cadastros` },
    { key: "cerebro", title: "Cérebro da IA", text: `Responda o questionário e envie documentos. Hoje: ${m.score}% (meta: 60%).`, done: m.score >= 60, href: `${b}/cerebro/questionario` },
    { key: "marca", title: "Kit da marca", text: "Logo, cores, fontes e fotos para artes, pôsteres e relatórios.", done: toBrand(kit).custom, href: `${b}/configuracoes/marca` },
    { key: "resumo", title: "Resumo diário por e-mail", text: "Escolha quem recebe o resumo do dia e os avisos urgentes.", done: emails > 0, href: `${b}/configuracoes/resumo` },
    { key: "equipe", title: "Convidar a equipe", text: "Recepção e profissionais com o perfil certo de acesso.", done: members > 1, href: `${b}/configuracoes/usuarios` },
    { key: "google", title: "Avaliações no Google", text: "Link para quem der nota alta avaliar a empresa.", done: !!s?.google_review_url, href: `${b}/configuracoes/atendimento` },
    { key: "agendamento", title: "Agendamento online", text: "Página para os clientes marcarem sozinhos, com o link para divulgar.", done: !!s?.booking_enabled, href: `${b}/configuracoes/atendimento` },
    { key: "ia", title: "Escolher a inteligência artificial", text: "Sem IA a Naya responde pelo Cérebro; com IA, conversa livremente. O passo a passo está na tela.", done: !!ai && ai.chat_provider !== "sistema", href: `${b}/configuracoes/ia` },
    { key: "canal", title: "Conectar um canal", text: "WhatsApp (Instagram vem na próxima fase), para a Naya atender de verdade.", done: connected > 0 && !client.demo, href: `${b}/configuracoes/canais` },
  ];
  // Passos de módulo desligado somem: Agenda (agendamento online), Marketing Digital (kit da marca, usado nas artes) e Satisfação
  // (link de avaliação no Google, oferecido a quem dá nota alta no NPS).
  const hidden = new Set([...(agendaOff ? ["agendamento"] : []), ...(marketingOff ? ["marca"] : []), ...(satisfacaoOff ? ["google"] : [])]);
  const visible = steps.filter((x) => !hidden.has(x.key));
  const counted = visible.filter((x) => !x.soon);
  return { steps: visible, done: counted.filter((x) => x.done).length, total: counted.length };
}
