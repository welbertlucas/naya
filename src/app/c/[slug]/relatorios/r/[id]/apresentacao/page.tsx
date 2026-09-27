import { notFound } from "next/navigation";
import { SlideDeck } from "@/components/slide-deck";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { slideFooter } from "@/lib/report-builder";
import { getBrand } from "@/lib/brand-kit-data";
import { getReport } from "@/lib/report-store";

// Apresentação em tela cheia com os slides guardados (já com as edições).
export default async function SavedPresentationPage({ params }: PageProps<"/c/[slug]/relatorios/r/[id]/apresentacao">) {
  const { slug, id } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "relatorios")) return null;
  const [r, brand] = await Promise.all([getReport(client.id, id), getBrand(client.id)]);
  if (!r) notFound();
  const base = `/c/${slug}/relatorios/r/${id}`;
  return (
    <SlideDeck meta={{ title: r.doc.title, client: r.doc.client, footer: slideFooter(r.doc), brand }} slides={r.slides}
      exitHref={base} editHref={`${base}/editar`} fileName={`apresentacao-${slug}-${r.date_from}-a-${r.date_to}`} />
  );
}
