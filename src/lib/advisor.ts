import "server-only";
import { chat } from "@/lib/ai";
import { parseTipGroups, pickContext, PROVIDER_LABEL, reportTipsInstructions } from "@/lib/ai-prompt";
import { knowledgeChunks, loadBrain } from "@/lib/brain-data";
import { adsReturn, brainMaturity, npsReport, panelSummary } from "@/lib/metrics";
import { aiRuntime } from "@/lib/reply-data";
import type { TipGroup } from "@/lib/report-builder";
import type { ReportPeriod } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";

// Sugestões do Cérebro da IA para o relatório (último slide, sem edição). Saem dos números do período,
// calculados pelo banco. Com "Sugestões escritas pela IA" ligado (Configurações → IA), a IA reescreve e completa
// usando os mesmos números e o Cérebro; se ela falhar, ficam as sugestões por regra.

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

export async function reportSuggestions(clientId: string, p: ReportPeriod, clientName = "a empresa"): Promise<{ groups: TipGroup[]; source: string }> {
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
  if (s.attendance_rate !== null && s.attendance_rate < 0.85) agenda.push(`Comparecimento de ${pct(s.attendance_rate)}: confirme os horários na véspera e ofereça remarcar em vez de faltar.`);
  if (s.no_show > 0) agenda.push(`Ofereça um novo horário para quem faltou (lista “Faltaram e não remarcaram” no Radar).`);

  const ads_: string[] = [];
  const best = ads.find((a) => a.booked > 0);
  if (best) ads_.push(`“${best.name}” trouxe ${best.contacts} contato(s) e ${best.booked} agendamento(s): vale manter ou aumentar a verba.`);
  for (const a of ads.filter((x) => x.contacts >= 3 && x.booked === 0).slice(0, 2)) ads_.push(`“${a.name}” trouxe ${a.contacts} contato(s) sem agendamento: revise a oferta ou a mensagem de boas-vindas.`);

  const satisfaction: string[] = [];
  if (nps.unanswered_detractors) satisfaction.push(`Responda ${nps.unanswered_detractors === 1 ? "o cliente insatisfeito" : `os ${nps.unanswered_detractors} clientes insatisfeitos`}: uma resposta rápida costuma recuperar a relação.`);
  if (nps.promoters) satisfaction.push(`Peça indicação aos ${nps.promoters} cliente(s) que deram nota 9 ou 10.`);
  if (!settings?.google_review_url) satisfaction.push("Cadastre o link de avaliação do Google para transformar notas altas em avaliações.");

  const retention: string[] = [];
  const c = cust as { gone: number } | null;
  if (c?.gone) retention.push(`Campanha de reativação para quem não vem há mais de 90 dias (lista “Clientes que sumiram” no Radar).`);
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
  const rules = { groups, source: "Calculado com os números do período e o Cérebro da Naya." };

  const ai = await aiRuntime(clientId);
  if (!ai.reportAI || !ai.chain.length || !ai.underBudget) return rules;
  const facts = [
    `Período: ${p.label}.`,
    `Conversas: ${s.conversations}; resolvidas só pela IA: ${pct(s.ai_only_rate)}; transferidas para a equipe: ${s.handoffs}.`,
    `Agendamentos: ${s.booked}; atendidos: ${s.attended}; faltas: ${s.no_show}; comparecimento: ${pct(s.attendance_rate)}; contatos novos: ${s.new_contacts}.`,
    `NPS: ${nps.nps ?? "—"}; promotores: ${nps.promoters ?? 0}; insatisfeitos sem resposta: ${nps.unanswered_detractors ?? 0}; link de avaliação no Google: ${settings?.google_review_url ? "sim" : "não"}.`,
    `Anúncios: ${ads.slice(0, 5).map((a) => `“${a.name}” ${a.contacts} contato(s), ${a.booked} agendamento(s)`).join("; ") || "nenhum"}.`,
    `Faltas por profissional: ${((pros ?? []) as { name: string; total: number; no_show_rate: number | null }[]).filter((r) => Number(r.total) > 0).map((r) => `${r.name} ${pct(r.no_show_rate === null ? null : Number(r.no_show_rate))} de ${r.total}`).join("; ") || "—"}.`,
    `Clientes que sumiram (mais de 90 dias): ${c?.gone ?? 0}; aniversários nos próximos 30 dias: ${birthdays ?? 0}.`,
    `Cérebro: ${brain.score}% completo; perguntas sem resposta: ${brain.pending}; próximos passos: ${brain.next_steps.slice(0, 3).join("; ") || "—"}.`,
    "",
    "Sugestões por regra (reescreva, junte e complete):",
    ...groups.flatMap((g) => g.items.map((i) => `- [${g.title}] ${i}`)),
  ].join("\n");
  const chunks = knowledgeChunks(await loadBrain(clientId)).filter((k) => !k.title.startsWith("Documento:"));
  const res = await chat({
    clientId, chain: ai.chain, task: "report", instructions: reportTipsInstructions(clientName, pickContext(chunks, "", 6000)),
    messages: [{ role: "user", content: facts }],
  });
  const written = res.ok ? parseTipGroups(res.text) : null;
  if (!res.ok || !written) return rules;
  return { groups: written, source: `Escrito pela IA (${PROVIDER_LABEL[res.provider]}) com os números do período e o Cérebro da Naya.` };
}
