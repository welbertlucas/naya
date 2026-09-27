import { type NextRequest } from "next/server";
import { CHANNEL_LABEL } from "@/lib/channels";
import { csvMoney, todayISO, toCsv } from "@/lib/csv";
import { reportPeriod } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";

// Planilhas dos relatórios (CSV), com o mesmo período da tela. Os números vêm das funções do banco.
export async function GET(request: NextRequest, ctx: RouteContext<"/c/[slug]/relatorios/exportar">) {
  const { slug } = await ctx.params;
  const supabase = await createClient();
  const { data: client } = await supabase.from("clients").select("id").eq("slug", slug).maybeSingle();
  if (!client) return new Response("Empresa não encontrada", { status: 404 });
  const { data: allowed } = await supabase.rpc("has_perm", { target: client.id, perm: "relatorios" });
  if (!allowed) return new Response("O seu perfil não tem acesso aos relatórios.", { status: 403 });

  const q = Object.fromEntries(request.nextUrl.searchParams);
  const p = reportPeriod(q);
  const args = { target: client.id, date_from: p.from, date_to: p.to };
  const rows = async (fn: string, extra: Record<string, unknown> = {}) => ((await supabase.rpc(fn, { ...args, ...extra })).data ?? []) as Record<string, number & string>[];
  const pct = (v: number | null) => (v === null ? "" : `${Math.round(Number(v) * 100)}%`);
  const sheets: Record<string, { title: string; rows: () => Promise<unknown[][]> }> = {
    mensal: { title: "Mês a mês", rows: async () => [["Mês", "Conversas", "Novos contatos", "Agendamentos", "Compareceram", "Vendas", "Faturamento"],
      ...(await rows("report_series", { grain: "month" })).map((m) => [m.bucket, m.conversations, m.new_contacts, m.booked, m.attended, m.sales, csvMoney(m.revenue)])] },
    canais: { title: "Por canal", rows: async () => [["Canal", "Conversas", "Só pela IA", "Transferidas", "Novos contatos", "Vendas", "Faturamento"],
      ...(await rows("report_channels")).map((c) => [CHANNEL_LABEL[c.channel] ?? c.channel, c.conversations, pct(c.ai_only_rate), c.handoffs, c.new_contacts, c.sales, csvMoney(c.revenue)])] },
    profissionais: { title: "Por profissional", rows: async () => [["Profissional", "Horários", "Compareceram", "Faltas", "Cancelados", "% faltas", "Faturamento", "Nota média", "Respostas"],
      ...(await rows("report_professionals")).map((r) => [r.name, r.total, r.attended, r.no_show, r.canceled, pct(r.no_show_rate), csvMoney(r.revenue), r.nps_avg === null ? "" : String(r.nps_avg).replace(".", ","), r.nps_responses])] },
    servicos: { title: "Por serviço", rows: async () => [["Serviço", "Horários", "Atendimentos", "Faltas", "Faturamento", "Preço médio"],
      ...(await rows("report_offerings")).map((o) => [o.name, o.total, o.attended, o.no_show, csvMoney(o.revenue), csvMoney(o.avg_price)])] },
    anuncios: { title: "Anúncios", rows: async () => [["Anúncio", "Contatos", "Agendamentos", "Vendas", "Faturamento"],
      ...(await rows("ads_return")).map((a) => [a.name, a.contacts, a.booked, a.sales, csvMoney(a.revenue)])] },
    clientes: { title: "Quem mais comprou", rows: async () => [["Cliente", "Visitas", "Compras", "Faturamento"],
      ...(await rows("report_top_customers", { lim: 500 })).map((t) => [t.name, t.visits, t.purchases, csvMoney(t.revenue)])] },
  };
  const report = q.r in sheets ? q.r : "mensal";
  const table: unknown[][] = [[`Período: ${p.label}`], [sheets[report].title], ...(await sheets[report].rows())];
  return new Response(toCsv(table), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="relatorio-${report}-${slug}-${p.de}-a-${p.ate}-${todayISO()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
