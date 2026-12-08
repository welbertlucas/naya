import Link from "next/link";
import { deleteReport } from "./actions";
import { ReportBuilderForm } from "@/components/report-builder-form";
import { ReportExportButton } from "@/components/report-export-button";
import { Card, Notice } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { AGENDA_SECTIONS, pickSections, TEMPLATES } from "@/lib/report-builder";
import { isModuleOff } from "@/lib/module-access-data";
import { listReports } from "@/lib/report-store";
import { reportPeriod } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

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
  const hide = (await isModuleOff(client.id, "agenda", "ui:relatorios")) ? [...AGENDA_SECTIONS] : [];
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
          hide={hide}
          initial={{ modelo: str("modelo") || "dono", secoes: pickSections(sp, hide), periodo: p.key, de: p.de, ate: p.ate, titulo: str("titulo") }}
        />
      </Card>

      <Card title="Gerar ata de reunião" note="independente dos relatórios">
        <div className="flex flex-wrap items-center gap-3">
          <Link href={`${base}/atas`} className="rounded-lg border border-line bg-surface px-4 py-2 text-sm hover:border-accent hover:text-accent">Ver atas de reunião</Link>
          <span className="text-xs text-muted">Crie, edite e baixe em PDF ou Word, para enviar a quem não usa o sistema.</span>
        </div>
      </Card>

      {hasPerm(perms, "exportar_dados") && (
        <Card title="Exportar dados" note="abre no Excel ou no Google Planilhas">
          <div className="flex flex-wrap items-center gap-3">
            <ReportExportButton slug={slug} />
            <span className="text-xs text-muted">Escolha o dado e o período no menu. {hide.length ? "Contatos" : "Contatos e agenda"} também têm o botão de exportar nas próprias telas. Cada exportação fica registrada.</span>
          </div>
        </Card>
      )}
      <Card title="Histórico" note={`${history.length} ${plural(history.length, "relatório", "relatórios")}`}>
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
