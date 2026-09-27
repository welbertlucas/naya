import { notFound } from "next/navigation";
import { ReportDocument } from "@/components/report-doc";
import { ReportToolbar } from "@/components/report-toolbar";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { slideFooter } from "@/lib/report-builder";
import { getBrand } from "@/lib/brand-kit-data";
import { builderQuery, getReport } from "@/lib/report-store";

const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

// Relatório guardado: os números de quando foi gerado.
export default async function SavedReportPage({ params }: PageProps<"/c/[slug]/relatorios/r/[id]">) {
  const { slug, id } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "relatorios")) return null;
  const [r, brand] = await Promise.all([getReport(client.id, id), getBrand(client.id)]);
  if (!r) notFound();
  return (
    <div className="flex flex-col gap-4">
      <ReportToolbar meta={{ title: r.doc.title, client: r.doc.client, footer: slideFooter(r.doc), brand }} slides={r.slides} base={`/c/${slug}/relatorios`} id={id} again={builderQuery(r.params)} fileName={`relatorio-${slug}-${r.date_from}-a-${r.date_to}`} />
      <p className="text-xs text-muted print:hidden">
        Gerado por {r.created_by_name ?? "—"} em {when(r.created_at)}{r.updated_at ? ` · slides editados por ${r.updated_by_name} em ${when(r.updated_at)}` : ""}. Os números são os do dia em que foi gerado; para atualizar, use “Gerar de novo”.
      </p>
      <ReportDocument doc={r.doc} brand={brand} />
    </div>
  );
}
