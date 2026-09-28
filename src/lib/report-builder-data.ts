import "server-only";
import { reportSuggestions } from "@/lib/advisor";
import { CHANNEL_LABEL } from "@/lib/channels";
import { adsReturn, brainMaturity, change, npsReport, panelCompare } from "@/lib/metrics";
import { type Block, type Chart, type Kpi, type ReportDoc, type SectionKey, SECTIONS } from "@/lib/report-builder";
import { monthLabel, type ReportPeriod } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";

// Monta o relatório com as seções escolhidas. Todos os números vêm das funções do banco (docs/METRICAS.md);
// aqui só se escolhe o que mostrar e se escreve em português.

const int = (v: number) => Math.round(v).toLocaleString("pt-BR");
const rate = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(Number(v) * 100)}%`);
const kpi = (label: string, value: string, now?: number | null, before?: number | null, extra: Partial<Kpi> = {}): Kpi => ({
  label, value, delta: now === undefined || before === undefined || now === null || before === null ? null : change(now, before), ...extra,
});
const trend = (d: number | null) => (d === null ? "" : d > 0 ? `subiu ${Math.round(d * 100)}%` : d < 0 ? `caiu ${Math.round(-d * 100)}%` : "ficou igual");
const channel = (k: string) => CHANNEL_LABEL[k] ?? k;

type Series = { bucket: string; conversations: number; new_contacts: number; booked: number; attended: number; sales: number; revenue: number };
type ChannelRow = { channel: string; conversations: number; ai_only: number; ai_only_rate: number | null; handoffs: number; new_contacts: number; sales: number; revenue: number };
type ProRow = { name: string; total: number; attended: number; no_show: number; canceled: number; no_show_rate: number | null; revenue: number; nps_avg: number | null; nps_responses: number };
type OfferingRow = { name: string; total: number; attended: number; no_show: number; revenue: number; avg_price: number | null };
type Customers = { base: number; new: number; active: number; returned: number; gone: number };
type TopRow = { name: string; visits: number; no_shows: number };

const numbers = <T,>(rows: unknown, text: string[] = []) =>
  ((rows ?? []) as Record<string, unknown>[]).map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, text.includes(k) || v === null ? v : Number(v)])) as T);

export async function buildReport(client: { id: string; name: string }, p: ReportPeriod, sections: SectionKey[], opts: { title?: string; notes?: string } = {}): Promise<ReportDoc> {
  const id = client.id;
  const want = (k: SectionKey) => sections.includes(k);
  const need = (...keys: SectionKey[]) => keys.some(want);
  const daily = p.days <= 62;
  const supabase = await createClient();
  const rpc = async (fn: string, args: Record<string, unknown>) => (await supabase.rpc(fn, args)).data;
  const range = { target: id, date_from: p.from, date_to: p.to };
  const prev = { target: id, date_from: p.prevFrom, date_to: p.prevTo };

  const [cmp, series, channels, pros, offers, ads, cust, prevCust, top, nps, brain, pending] = await Promise.all([
    need("resumo", "atendimento", "evolucao", "agenda") ? panelCompare(id, p.from, p.to) : null,
    need("evolucao") ? rpc("report_series", { ...range, grain: daily ? "day" : "month" }) : null,
    need("atendimento") ? rpc("report_channels", range) : null,
    need("agenda", "nps") ? rpc("report_professionals", range) : null,
    want("servicos") ? rpc("report_offerings", range) : null,
    need("resumo", "anuncios") ? adsReturn(id, p.from, p.to) : [],
    need("resumo", "clientes") ? rpc("report_customers", range) : null,
    want("clientes") ? rpc("report_customers", prev) : null,
    want("clientes") ? rpc("report_top_visitors", { ...range, lim: 10 }) : null,
    need("resumo", "nps") ? npsReport(id, p.from, p.to) : null,
    want("cerebro") ? brainMaturity(id) : null,
    want("cerebro") ? supabase.from("brain_pending").select("question, created_at").eq("client_id", id).eq("status", "aberta").order("created_at", { ascending: false }).limit(10).then((r) => r.data ?? []) : [],
  ]);
  const s = cmp?.current, b = cmp?.previous;
  const ser = numbers<Series>(series, ["bucket"]);
  const chs = numbers<ChannelRow>(channels, ["channel"]);
  const prs = numbers<ProRow>(pros, ["name"]);
  const ofs = numbers<OfferingRow>(offers, ["name"]);
  const tops = numbers<TopRow>(top, ["contact_id", "name"]);
  const cu = cust as Customers | null, pcu = prevCust as Customers | null;
  const blocks: Block[] = [];
  const add = (key: SectionKey, block: Omit<Block, "key" | "title">) => blocks.push({ key, title: SECTIONS.find((x) => x.key === key)!.title, ...block });

  if (want("resumo") && s && b) {
    const insights: string[] = [];
    const dConv = change(s.conversations, b.conversations);
    if (s.conversations) insights.push(`A Naya atendeu ${int(s.conversations)} conversa(s) e resolveu ${rate(s.ai_only_rate)} delas sem precisar da equipe.`);
    if (dConv !== null) insights.push(`As conversas ${trend(dConv)} em relação a ${p.compareLabel}.`);
    const bestAd = ads.find((a) => a.contacts > 0);
    if (bestAd) insights.push(`O anúncio “${bestAd.name}” foi o que mais trouxe contatos: ${int(bestAd.contacts)}, com ${int(bestAd.booked)} agendamento(s).`);
    if (s.attendance_rate !== null && s.attendance_rate < 0.85) insights.push(`O comparecimento foi de ${rate(s.attendance_rate)}: vale reforçar a confirmação na véspera.`);
    if (nps?.nps !== null && nps?.nps !== undefined) insights.push(`NPS de ${nps.nps} com ${int(nps.responses)} resposta(s)${nps.nps >= 75 ? ": clientes muito satisfeitos" : nps.nps >= 50 ? ": bom, com espaço para melhorar" : ": atenção à experiência do cliente"}.`);

    add("resumo", {
      kpis: [
        kpi("Conversas", int(s.conversations), s.conversations, b.conversations),
        kpi("Resolvidas só pela IA", rate(s.ai_only_rate), s.ai_only_rate, b.ai_only_rate),
        kpi("Agendamentos marcados", int(s.booked), s.booked, b.booked),
        kpi("Comparecimento", rate(s.attendance_rate), s.attendance_rate, b.attendance_rate),
        kpi("Novos contatos", int(s.new_contacts), s.new_contacts, b.new_contacts),
        kpi("Faltas", int(s.no_show), s.no_show, b.no_show, { lowerIsBetter: true }),
        kpi("Transferidas para a equipe", int(s.handoffs), s.handoffs, b.handoffs, { lowerIsBetter: true }),
        kpi("NPS", s.nps === null ? "—" : String(s.nps), s.nps, b.nps),
      ],
      charts: [],
      insights,
    });
  }

  if (want("atendimento") && s && b) {
    const best = [...chs].sort((x, y) => y.conversations - x.conversations)[0];
    add("atendimento", {
      kpis: [
        kpi("Conversas", int(s.conversations), s.conversations, b.conversations),
        kpi("Resolvidas só pela IA", rate(s.ai_only_rate), s.ai_only_rate, b.ai_only_rate),
        kpi("Transferidas para a equipe", int(s.handoffs), s.handoffs, b.handoffs, { lowerIsBetter: true }),
        kpi("Novos contatos", int(s.new_contacts), s.new_contacts, b.new_contacts),
      ],
      charts: [
        { type: "pie", title: "Conversas por canal", items: chs.map((c) => ({ label: channel(c.channel), value: c.conversations })) },
        { type: "bars", title: "Novos contatos por canal", items: chs.filter((c) => c.new_contacts).map((c) => ({ label: channel(c.channel), value: c.new_contacts })) },
      ],
      table: { title: "Por canal", head: ["Canal", "Conversas", "Só pela IA", "Transferidas", "Novos contatos"],
        rows: chs.map((c) => [channel(c.channel), int(c.conversations), rate(c.ai_only_rate), int(c.handoffs), int(c.new_contacts)]) },
      insights: best ? [`${channel(best.channel)} foi o canal com mais conversas (${int(best.conversations)}).`] : [],
    });
  }

  if (want("evolucao")) {
    const label = (k: string) => (daily ? `${k.slice(8, 10)}/${k.slice(5, 7)}` : monthLabel(k));
    const best = [...ser].sort((x, y) => y.conversations - x.conversations)[0];
    const charts: Chart[] = [
      { type: "column", title: daily ? "Conversas e contatos novos por dia" : "Conversas e contatos novos por mês", labels: ser.map((r) => label(r.bucket)),
        series: [{ label: "Conversas", values: ser.map((r) => r.conversations), color: "#6B46E5" }, { label: "Contatos novos", values: ser.map((r) => r.new_contacts), color: "#B9A4FF" }] },
      { type: "column", title: daily ? "Agendamentos e comparecimentos por dia" : "Agendamentos e comparecimentos por mês", labels: ser.map((r) => label(r.bucket)),
        series: [{ label: "Agendamentos", values: ser.map((r) => r.booked), color: "#6B46E5" }, { label: "Compareceram", values: ser.map((r) => r.attended), color: "#1D7A45" }] },
    ];
    add("evolucao", {
      kpis: s && b ? [kpi("Conversas", int(s.conversations), s.conversations, b.conversations), kpi("Agendamentos marcados", int(s.booked), s.booked, b.booked), kpi("Compareceram", int(s.attended), s.attended, b.attended)] : [],
      charts,
      table: daily ? undefined : { title: "Mês a mês", head: ["Mês", "Conversas", "Novos contatos", "Agendamentos", "Compareceram"],
        rows: ser.map((r) => [monthLabel(r.bucket), int(r.conversations), int(r.new_contacts), int(r.booked), int(r.attended)]) },
      insights: best?.conversations ? [`O ${daily ? "dia" : "mês"} com mais conversas foi ${label(best.bucket)} (${int(best.conversations)}).`] : [],
    });
  }

  if (want("agenda") && s) {
    const worst = prs.filter((r) => r.total >= 5 && r.no_show_rate !== null).sort((x, y) => (y.no_show_rate ?? 0) - (x.no_show_rate ?? 0))[0];
    add("agenda", {
      kpis: [kpi("Comparecimento", rate(s.attendance_rate)), kpi("Compareceram", int(s.attended)), kpi("Faltas", int(s.no_show), undefined, undefined, { lowerIsBetter: true }), kpi("Cancelamentos", int(s.canceled), undefined, undefined, { lowerIsBetter: true })],
      charts: [
        { type: "pie", title: "Situação dos horários", items: [{ label: "Compareceram", value: s.attended }, { label: "Faltaram", value: s.no_show }, { label: "Cancelados", value: s.canceled }] },
        { type: "bars", title: "Atendimentos por profissional", items: prs.filter((r) => r.attended).map((r) => ({ label: r.name, value: r.attended })) },
      ],
      table: { title: "Por profissional", head: ["Profissional", "Horários", "Compareceram", "Faltas", "% faltas", "Cancelados"],
        rows: prs.map((r) => [r.name, int(r.total), int(r.attended), int(r.no_show), rate(r.no_show_rate), int(r.canceled)]) },
      insights: worst && (worst.no_show_rate ?? 0) >= 0.1 ? [`${worst.name} teve ${rate(worst.no_show_rate)} de faltas: vale reforçar a confirmação na véspera.`] : [],
    });
  }

  if (want("servicos")) {
    add("servicos", {
      kpis: [],
      charts: [
        { type: "bars", title: "Horários por serviço", items: ofs.filter((o) => o.total).slice(0, 8).map((o) => ({ label: o.name, value: o.total })) },
        { type: "pie", title: "Atendimentos por serviço", items: ofs.map((o) => ({ label: o.name, value: o.attended })) },
      ],
      table: { title: "Serviços", head: ["Serviço", "Horários", "Atendimentos", "Faltas"],
        rows: ofs.map((o) => [o.name, int(o.total), int(o.attended), int(o.no_show)]) },
      insights: (() => { const top = [...ofs].sort((x, y) => y.total - x.total)[0]; return top?.total ? [`${top.name} foi o serviço mais procurado (${int(top.total)} horários).`] : []; })(),
    });
  }

  if (want("anuncios")) {
    const used = ads.filter((a) => a.contacts || a.booked);
    add("anuncios", {
      kpis: [kpi("Contatos por anúncio", int(used.reduce((t, a) => t + a.contacts, 0))), kpi("Agendamentos", int(used.reduce((t, a) => t + a.booked, 0)))],
      charts: used.length ? [{ type: "bars", title: "Contatos por anúncio", items: used.filter((a) => a.contacts).map((a) => ({ label: a.name, value: a.contacts })) }] : [],
      table: { title: "Anúncios", head: ["Anúncio", "Contatos", "Agendamentos"], rows: used.map((a) => [a.name, int(a.contacts), int(a.booked)]) },
      insights: used.length ? [] : ["Nenhum anúncio trouxe contatos no período. Quando o cliente chega por um anúncio que abre o WhatsApp, a Meta informa qual foi."],
    });
  }

  if (want("clientes") && cu) {
    add("clientes", {
      kpis: [
        kpi("Contatos na base", int(cu.base)), kpi("Contatos novos", int(cu.new), cu.new, pcu?.new),
        kpi("Atendidos no período", int(cu.active), cu.active, pcu?.active), kpi("Voltaram", int(cu.returned)),
      ],
      charts: [
        { type: "pie", title: "Clientes do período", items: [{ label: "Primeira vez", value: Math.max(0, cu.active - cu.returned) }, { label: "Voltaram", value: cu.returned }] },
        { type: "bars", title: "Quem mais veio", items: tops.filter((t) => t.visits).map((t) => ({ label: t.name, value: t.visits })) },
      ],
      insights: [],
    });
  }

  if (want("nps") && nps) {
    add("nps", {
      kpis: [kpi("NPS", nps.nps === null ? "—" : String(nps.nps)), kpi("Respostas", int(nps.responses)), kpi("Promotores", rate(nps.promoters_rate)), kpi("Detratores", rate(nps.detractors_rate), undefined, undefined, { lowerIsBetter: true }), kpi("Taxa de resposta", rate(nps.response_rate)), kpi("Clicaram para avaliar no Google", int(nps.google.clicked))],
      charts: [
        { type: "pie", title: "Respostas", items: [{ label: "Promotores (9-10)", value: nps.promoters }, { label: "Neutros (7-8)", value: nps.passives }, { label: "Detratores (0-6)", value: nps.detractors }] },
        { type: "bars", title: "Nota média por profissional", items: nps.by_professional.map((g) => ({ label: g.label, value: Number(g.avg) })) },
      ],
      insights: nps.unanswered_detractors ? [nps.unanswered_detractors === 1 ? "1 cliente insatisfeito ainda sem resposta da equipe." : `${int(nps.unanswered_detractors)} clientes insatisfeitos ainda sem resposta da equipe.`] : [],
    });
  }

  if (want("cerebro") && brain) {
    add("cerebro", {
      kpis: [kpi("Quanto a Naya conhece a empresa", `${brain.score}%`), kpi("Perguntas frequentes", int(brain.faqs)), kpi("Perguntas sem resposta", int(brain.pending), undefined, undefined, { lowerIsBetter: true })],
      charts: [],
      table: pending.length ? { title: "O que a Naya ainda não soube responder", head: ["Pergunta"], rows: pending.map((q) => [q.question]) } : undefined,
      insights: brain.next_steps.slice(0, 3).map((x) => `Próximo passo: ${x}.`),
    });
  }

  if (want("sugestoes")) {
    const tips = await reportSuggestions(id, p, client.name);
    add("sugestoes", { kpis: [], charts: [], insights: [], groups: tips.groups, source: tips.source });
  }

  return {
    title: opts.title?.trim().slice(0, 120) || "Relatório de resultados",
    client: client.name,
    unit: null,
    period: p.label,
    compare: p.compareLabel,
    generatedAt: new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
    notes: (opts.notes ?? "").trim().slice(0, 2000),
    blocks,
  };
}
