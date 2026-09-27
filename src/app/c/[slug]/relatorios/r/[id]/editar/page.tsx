import { notFound } from "next/navigation";
import { SlideEditor } from "@/components/slide-editor";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { slideFooter } from "@/lib/report-builder";
import { getBrand } from "@/lib/brand-kit-data";
import { getReport } from "@/lib/report-store";

// Editor da apresentação: textos, números, gráficos, tabelas e a ordem dos slides.
export default async function EditSlidesPage({ params }: PageProps<"/c/[slug]/relatorios/r/[id]/editar">) {
  const { slug, id } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "relatorios")) return null;
  const [r, brand] = await Promise.all([getReport(client.id, id), getBrand(client.id)]);
  if (!r) notFound();
  return <SlideEditor slug={slug} id={id} title={r.doc.title} footer={slideFooter(r.doc)} client={r.doc.client} initial={r.slides} brand={brand} />;
}
