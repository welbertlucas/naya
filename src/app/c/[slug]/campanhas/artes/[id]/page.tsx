import { notFound } from "next/navigation";
import { deleteArt } from "../actions";
import { ArtEditor } from "@/components/art-editor";
import { Notice } from "@/components/ui";
import { cleanContent, isTemplate, type PlacementKey } from "@/lib/arts";
import { getBrand } from "@/lib/brand-kit-data";
import { getClientBySlug } from "@/lib/data";
import { SMART_LISTS } from "@/lib/radar";
import { createClient } from "@/lib/supabase/server";

// Editor de uma arte.
export default async function ArtPage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/artes/[id]">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [{ data: art }, { data: uploads }, brand] = await Promise.all([
    supabase.from("content_arts").select("*").eq("client_id", client.id).eq("id", id).maybeSingle(),
    supabase.storage.from("artes").list(client.id, { limit: 60, sortBy: { column: "created_at", order: "desc" } }),
    getBrand(client.id),
  ]);
  if (!art) notFound();
  const fileUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/artes/${path}`;
  const photos = (uploads ?? []).filter((f) => f.name && !f.name.startsWith(".")).map((f) => ({ path: `${client.id}/${f.name}`, url: fileUrl(`${client.id}/${f.name}`) }));
  return (
    <div className="flex flex-col gap-3">
      <Notice message={aviso} />
      <ArtEditor
        slug={slug} clientId={client.id} photos={photos} brand={brand}
        lists={SMART_LISTS.map((l) => ({ key: l.key, title: l.title }))}
        art={{ id: art.id, title: art.title, prompt: art.prompt, template: isTemplate(art.template) ? art.template : "foto", content: cleanContent(art.content), captions: (art.captions ?? {}) as Record<string, string>, hashtags: art.hashtags ?? [], placements: (art.placements ?? []) as PlacementKey[] }}
      />
      <form action={deleteArt} className="self-start">
        <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} />
        <button className="text-xs text-muted hover:text-bad hover:underline">Excluir arte</button>
      </form>
    </div>
  );
}
