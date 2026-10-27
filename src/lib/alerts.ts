import "server-only";
import { countEvoOff } from "@/lib/evo/data";
import { countGatewayNotConnected } from "@/lib/gateway/disconnected-view";
import { countAbandonedInbound } from "@/lib/inbound-failures-view";
import { alerts as fetchAlerts } from "@/lib/metrics";

// Central de avisos (como no Motriz): o que pede atenção agora, conforme as permissões de quem está logado.
// Os números vêm da função alerts do banco.
export type Alert = { key: string; icon: string; title: string; detail: string; count: number; href: string; tone: "bad" | "warn" | "info" };

export async function getAlerts(clientId: string, slug: string, perms: string[]): Promise<Alert[]> {
  const can = (p: string) => perms.includes("*") || perms.includes(p);
  const [a, lost, offline, evoOff] = await Promise.all([fetchAlerts(clientId), can("conversas") ? countAbandonedInbound(clientId).catch(() => 0) : Promise.resolve(0), can("configuracoes") ? countGatewayNotConnected(clientId) : Promise.resolve(0), can("configuracoes") ? countEvoOff(clientId) : Promise.resolve(0)]);
  const b = `/c/${slug}`;
  const list: (Alert | false)[] = [
    lost > 0 && { key: "nao-recebidas", icon: "📨", title: "Mensagens de clientes que não chegaram", detail: "A Naya não conseguiu guardar: leia e responda por fora", count: lost, href: `${b}/conversas/nao-recebidas`, tone: "bad" },
    offline > 0 && { key: "whatsapp-qr", icon: "📱", title: "WhatsApp por QR Code desconectado", detail: "A Naya não responde nem envia por ele: reconecte em Canais", count: offline, href: `${b}/configuracoes/canais`, tone: "bad" },
    evoOff > 0 && { key: "evo", icon: "🔌", title: "Conector do EVO desligado", detail: "A Naya parou de ler as cobranças do EVO: veja o motivo e religue em Integrações", count: evoOff, href: `${b}/configuracoes/integracoes`, tone: "bad" },
    can("conversas") && a.waiting > 0 && { key: "espera", icon: "💬", title: "Esperando resposta da equipe", detail: "Conversas transferidas pela Naya", count: a.waiting, href: `${b}/conversas?status=espera`, tone: "bad" },
    can("nps") && a.detractors > 0 && { key: "detratores", icon: "😟", title: "Notas baixas sem resposta", detail: "Últimos 30 dias na Satisfação", count: a.detractors, href: `${b}/nps`, tone: "bad" },
    can("agenda") && a.pending_approval > 0 && { key: "aprovacao", icon: "🔔", title: "Agendamentos esperando aprovação", detail: "Pedidos pelo site ou pela Naya", count: a.pending_approval, href: `${b}/agenda`, tone: "warn" },
    can("agenda") && a.unconfirmed_tomorrow > 0 && { key: "confirmar", icon: "📅", title: "Horários de amanhã sem confirmação", detail: "Confirme para evitar faltas", count: a.unconfirmed_tomorrow, href: `${b}/agenda`, tone: "warn" },
    can("radar") && a.team_tasks > 0 && { key: "tarefas", icon: "📋", title: "Lembretes para a equipe", detail: "Indicações novas, agendamentos online e outros", count: a.team_tasks, href: `${b}/radar?aba=fila`, tone: "warn" },
    can("cerebro") && a.brain_pending > 0 && { key: "cerebro", icon: "🧠", title: "Perguntas que a Naya não soube", detail: "Responda uma vez e ela aprende", count: a.brain_pending, href: `${b}/cerebro/perguntas`, tone: "info" },
    can("campanhas") && a.rewards > 0 && { key: "premios", icon: "🎁", title: "Prêmios de indicação a entregar", detail: "Marque quando a pessoa usar", count: a.rewards, href: `${b}/campanhas/indicacoes`, tone: "info" },
    can("configuracoes") && a.ai_budget_pct !== null && a.ai_budget_pct >= 0.8 && { key: "ia", icon: "⚠️", title: "Teto de gasto da IA quase no fim", detail: `${Math.round(a.ai_budget_pct * 100)}% do teto de hoje usado`, count: 1, href: `${b}/configuracoes/ia`, tone: "warn" },
  ];
  const order = { bad: 0, warn: 1, info: 2 };
  return list.filter((x): x is Alert => !!x).sort((x, y) => order[x.tone] - order[y.tone]);
}
