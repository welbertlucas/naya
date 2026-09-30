import { notFound } from "next/navigation";
import { AtaEditor } from "@/components/ata-editor";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { getAta } from "@/lib/meeting-minutes-store";

export default async function AtaPage({ params }: PageProps<"/c/[slug]/relatorios/atas/[id]">) {
  const { slug, id } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "relatorios")) return null;
  const ata = await getAta(client.id, id);
  if (!ata) notFound();
  return (
    <AtaEditor
      slug={slug} id={id} base={`/c/${slug}/relatorios/atas`}
      initialTitle={ata.title} initialContent={ata.content}
      createdByName={ata.created_by_name} createdAt={ata.created_at}
      updatedByName={ata.updated_by_name} updatedAt={ata.updated_at}
    />
  );
}
