import Link from "next/link";
import { deleteReport } from "./actions";
import { ReportBuilderForm } from "@/components/report-builder-form";
import { Card, DownloadIcon, Notice } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { pickSections, TEMPLATES } from "@/lib/report-builder";
import { listReports } from "@/lib/report-store";
import { PERIODS as REPORT_PERIODS, reportPeriod } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
const modelName = (k: string | null) => TEMPLATES.find((t) => t.key === k)?.title ?? "Personalizado";

// Relatórios: gerar um relatório ou apresentação e o histórico de tudo que já foi gerado.
export default async function ReportsPage({ params, searchParams }: PageProps<"/c/[slug]/relatorios">) {
  const { slug } = await params;
  const sp = await searchParams;
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "relatorios")) return null;
  const supabase = await createClient();
  const manager = hasPerm(perms, "equipe");
  const [history, { data: auth }] = await Promise.all([listReports(client.id), supabase.auth.getUser()]);
  const p = reportPeriod(sp);
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const base = `/c/${slug}/relatorios`;

  return (
    <div className="flex flex-col gap-6">
      <Notice message={sp.aviso} />
      <Card title="Gerar relatório ou apresentação" note="fica guardado no histórico">
        <ReportBuilderForm
          slug={slug}
          canFinance
          initial={{ modelo: str("modelo") || "dono", secoes: pickSections(sp), periodo: p.key, de: p.de, ate: p.ate, titulo: str("titulo"), obs: str("obs") }}
        />
      </Card>

      <Card title="Baixar planilha" note="abre no Excel ou no Google Planilhas">
        <form action={`/c/${slug}/relatorios/exportar`} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm">Dados
            <select name="r" className="rounded-lg border border-line bg-ground px-3 py-2 text-sm">
              {[["mensal", "Mês a mês"], ["canais", "Por canal"], ["profissionais", "Por profissional"], ["servicos", "Por serviço"], ["anuncios", "Anúncios"], ["contatos", "Quem mais veio"]].map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">Período
            <select name="periodo" defaultValue="mes" className="rounded-lg border border-line bg-ground px-3 py-2 text-sm">
              {REPORT_PERIODS.filter((x) => x.key !== "outro").map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </label>
          <button className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-4 py-2 text-sm hover:border-accent hover:text-accent"><DownloadIcon /> Baixar</button>
          <span className="text-xs text-muted">Contatos, conversas, agenda e satisfação também têm o botão “Baixar planilha” nas próprias telas.</span>
        </form>
      </Card>
      <Card title="Histórico" note={`${history.length} relatório(s)`}>
        {history.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr><th className="py-2 pr-3 font-medium">Relatório</th><th className="py-2 pr-3 font-medium">Período</th><th className="py-2 pr-3 font-medium">Gerado por</th><th className="py-2 pr-3 font-medium">Última edição</th><th className="py-2 font-medium" /></tr>
              </thead>
              <tbody>
                {history.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="py-2.5 pr-3">
                      <Link href={`${base}/r/${r.id}`} className="font-medium hover:underline">{r.title}</Link>
                      <div className="text-xs text-muted">{modelName(r.template)}</div>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{r.period_label}</td>
                    <td className="py-2.5 pr-3"><div>{r.created_by_name ?? "—"}</div><div className="text-xs text-muted">{when(r.created_at)}</div></td>
                    <td className="py-2.5 pr-3">{r.updated_at ? <><div>{r.updated_by_name}</div><div className="text-xs text-muted">{when(r.updated_at)}</div></> : <span className="text-muted">—</span>}</td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs">
                        <Link href={`${base}/r/${r.id}`} className="text-accent hover:underline">Abrir</Link>
                        <Link href={`${base}/r/${r.id}/apresentacao`} className="text-accent hover:underline">Apresentar</Link>
                        <Link href={`${base}/r/${r.id}/editar`} className="text-accent hover:underline">Editar capa e próximos passos</Link>
                        {(manager || r.created_by === auth.user?.id) && (
                          <form action={deleteReport}>
                            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={r.id} />
                            <button className="text-bad hover:underline">Excluir</button>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-muted">Nenhum relatório gerado ainda. Os que você gerar aparecem aqui, com quem gerou e quando.</p>}
      </Card>
    </div>
  );
}
