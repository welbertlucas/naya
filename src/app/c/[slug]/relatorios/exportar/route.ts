import { type NextRequest } from "next/server";
import { CHANNEL_LABEL } from "@/lib/channels";
import { todayISO, toCsv } from "@/lib/csv";
import { reportPeriod } from "@/lib/reports";
import { exportGate, logExport } from "@/lib/export-access";

// Planilhas dos relatórios (CSV), com o mesmo período da tela. Os números vêm das funções do banco.
export async function GET(request: NextRequest, ctx: RouteContext<"/c/[slug]/relatorios/exportar">) {
  const { slug } = await ctx.params;
  const gate = await exportGate(slug, "relatorios"); // permissão de Relatórios + "exportar_dados"
  if (gate instanceof Response) return gate;
  const supabase = gate.supabase;
  const client = { id: gate.clientId };

  const q = Object.fromEntries(request.nextUrl.searchParams);
  const p = reportPeriod(q);
  const args = { target: client.id, date_from: p.from, date_to: p.to };
  const rows = async (fn: string, extra: Record<string, unknown> = {}) => ((await supabase.rpc(fn, { ...args, ...extra })).data ?? []) as Record<string, number & string>[];
  const pct = (v: number | null) => (v === null ? "" : `${Math.round(Number(v) * 100)}%`);
  const sheets: Record<string, { title: string; rows: () => Promise<unknown[][]> }> = {
    mensal: { title: "Mês a mês", rows: async () => [["Mês", "Conversas", "Novos contatos", "Agendamentos", "Compareceram"],
      ...(await rows("report_series", { grain: "month" })).map((m) => [m.bucket, m.conversations, m.new_contacts, m.booked, m.attended])] },
    canais: { title: "Por canal", rows: async () => [["Canal", "Conversas", "Só pela IA", "Transferidas", "Novos contatos"],
      ...(await rows("report_channels")).map((c) => [CHANNEL_LABEL[c.channel] ?? c.channel, c.conversations, pct(c.ai_only_rate), c.handoffs, c.new_contacts])] },
    profissionais: { title: "Por profissional", rows: async () => [["Profissional", "Horários", "Compareceram", "Faltas", "Cancelados", "% faltas", "Nota média", "Respostas"],
      ...(await rows("report_professionals")).map((r) => [r.name, r.total, r.attended, r.no_show, r.canceled, pct(r.no_show_rate), r.nps_avg === null ? "" : String(r.nps_avg).replace(".", ","), r.nps_responses])] },
    servicos: { title: "Por serviço", rows: async () => [["Serviço", "Horários", "Atendimentos", "Faltas"],
      ...(await rows("report_offerings")).map((o) => [o.name, o.total, o.attended, o.no_show])] },
    anuncios: { title: "Anúncios", rows: async () => [["Anúncio", "Contatos", "Agendamentos"],
      ...(await rows("ads_return")).map((a) => [a.name, a.contacts, a.booked])] },
    contatos: { title: "Quem mais veio", rows: async () => [["Contato", "Visitas", "Faltas"],
      ...(await rows("report_top_visitors", { lim: 500 })).map((t) => [t.name, t.visits, t.no_shows])] },
  };
  const report = q.r in sheets ? q.r : "mensal";
  const table: unknown[][] = [[`Período: ${p.label}`], [sheets[report].title], ...(await sheets[report].rows())];
  const fileName = `relatorio-${report}-${slug}-${p.de}-a-${p.ate}-${todayISO()}.csv`;
  const logged = await logExport(gate, { dataset: `relatorio:${report}`, scope: "filtro", count: Math.max(0, table.length - 3), fields: (table[2] as string[]).map(String), filters: { periodo: p.label, de: p.de, ate: p.ate }, fileName });
  if (!logged) return new Response("Não foi possível registrar a exportação. Tente de novo.", { status: 500 });
  return new Response(toCsv(table), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
