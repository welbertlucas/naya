import "server-only";
import { adsReturn, brainMaturity, npsReport, panelSummary } from "@/lib/metrics";
import type { TipGroup } from "@/lib/report-builder";
import type { ReportPeriod } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";

// Sugestões do Cérebro da IA para o relatório (último slide, sem edição). Saem dos números do período,
// calculados pelo banco; quando a IA estiver ligada, ela poderá reescrever e completar com o conhecimento do Cérebro.

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

export async function reportSuggestions(clientId: string, p: ReportPeriod): Promise<{ groups: TipGroup[]; source: string }> {
  const supabase = await createClient();
  const [s, ads, nps, brain, { data: pros }, { data: cust }, { data: settings }, { count: birthdays }] = await Promise.all([
    panelSummary(clientId, p.from, p.to),
    adsReturn(clientId, p.from, p.to),
    npsReport(clientId, p.from, p.to),
    brainMaturity(clientId),
    supabase.rpc("report_professionals", { target: clientId, date_from: p.from, date_to: p.to }),
    supabase.rpc("report_customers", { target: clientId, date_from: p.from, date_to: p.to }),
    supabase.from("client_settings").select("google_review_url").eq("client_id", clientId).maybeSingle(),
    supabase.from("contact_crm").select("id", { count: "exact", head: true }).eq("client_id", clientId).gte("days_to_birthday", 0).lte("days_to_birthday", 30),
  ]);

  const service: string[] = [];
  if (s.ai_only_rate !== null && s.ai_only_rate < 0.7) service.push(`A Naya resolveu ${pct(s.ai_only_rate)} das conversas sozinha. Responder as perguntas pendentes no Cérebro faz esse número subir.`);
  if (brain.pending > 0) service.push(`${brain.pending} pergunta(s) que a Naya não soube responder esperam a sua resposta em Cérebro da IA → Ensine a Naya.`);
  if (s.handoffs >= 5) service.push(`${s.handoffs} conversas foram transferidas para a equipe: veja os resumos para descobrir o que a Naya precisa aprender.`);

  const agenda: string[] = [];
  const worst = ((pros ?? []) as { name: string; total: number; no_show_rate: number | null }[])
    .filter((r) => Number(r.total) >= 5 && r.no_show_rate !== null).sort((a, b) => Number(b.no_show_rate) - Number(a.no_show_rate))[0];
  if (worst && Number(worst.no_show_rate) >= 0.1) agenda.push(`${worst.name} teve ${pct(Number(worst.no_show_rate))} de faltas: ligue a confirmação 24h antes e o lembrete 2h antes.`);
  if (s.attendance_rate !== null && s.attendance_rate < 0.85) agenda.push(`Comparecimento de ${pct(s.attendance_rate)}: peça sinal por Pix nos serviços mais longos para reduzir faltas.`);
  if (s.no_show > 0) agenda.push(`Ofereça um novo horário para quem faltou (lista “Faltaram e não remarcaram” no Radar).`);

  const ads_: string[] = [];
  const best = ads.find((a) => a.revenue > 0);
  if (best) ads_.push(`“${best.name}” trouxe ${money(best.revenue)} em vendas: vale manter ou aumentar a verba.`);
  for (const a of ads.filter((x) => x.contacts >= 3 && x.sales === 0).slice(0, 2)) ads_.push(`“${a.name}” trouxe ${a.contacts} contato(s) sem venda: revise a oferta ou a mensagem de boas-vindas.`);

  const satisfaction: string[] = [];
  if (nps.unanswered_detractors) satisfaction.push(`Responda ${nps.unanswered_detractors === 1 ? "o cliente insatisfeito" : `os ${nps.unanswered_detractors} clientes insatisfeitos`}: uma resposta rápida costuma recuperar a relação.`);
  if (nps.promoters) satisfaction.push(`Peça indicação aos ${nps.promoters} cliente(s) que deram nota 9 ou 10.`);
  if (!settings?.google_review_url) satisfaction.push("Cadastre o link de avaliação do Google para transformar notas altas em avaliações.");

  const retention: string[] = [];
  const c = cust as { gone: number } | null;
  if (c?.gone) retention.push(`Campanha de reativação para ${c.gone} cliente(s) que não compram há mais de 90 dias.`);
  if (birthdays) retention.push(`${birthdays} cliente(s) fazem aniversário nos próximos 30 dias: um presente simples traz de volta.`);

  const brainTips = brain.next_steps.slice(0, 3);

  const groups: TipGroup[] = [
    { title: "Atendimento", items: service },
    { title: "Agenda", items: agenda },
    { title: "Anúncios", items: ads_ },
    { title: "Satisfação", items: satisfaction },
    { title: "Retenção", items: retention },
    { title: "Cérebro da IA", items: brainTips },
  ].filter((g) => g.items.length);
  return { groups, source: "Calculado com os números do período e o Cérebro da Naya." };
}
