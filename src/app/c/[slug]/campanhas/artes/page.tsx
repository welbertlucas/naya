import Link from "next/link";
import { createBlankArt } from "./actions";
import { ArtCreateForm } from "@/components/art-create-form";
import { ArtPromptForm } from "@/components/art-prompt-form";
import { ArtTabs } from "@/components/art-tabs";
import { AttachIcon, Card, Notice, PaletteIcon } from "@/components/ui";
import { PLACEMENTS, type PlacementKey } from "@/lib/arts";
import { expiringPhotos, ORPHAN_DELETE_DAYS } from "@/lib/art-photos";
import { getBrand } from "@/lib/brand-kit-data";
import { getClientBySlug } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

// Criador de artes: novo pedido e as artes já criadas.
export default async function ArtsPage({ params, searchParams }: PageProps<"/c/[slug]/campanhas/artes">) {
  const { slug } = await params;
  const { aviso, n } = await searchParams;
  // 24 por vez; "Ver mais" soma outras 24 (cada miniatura é desenhada na hora, então não carregamos tudo de uma vez).
  const limit = Math.min(240, Math.max(24, Number(n) || 24));
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [{ data: rows }, brand, expiring] = await Promise.all([
    supabase.from("content_arts").select("id, title, placements, made_by_ai, created_by_name, created_at, updated_at").eq("client_id", client.id).order("created_at", { ascending: false }).limit(limit + 1),
    getBrand(client.id),
    expiringPhotos(supabase, client.id).catch(() => []),
  ]);
  const arts = (rows ?? []).slice(0, limit);
  const hasMore = (rows ?? []).length > limit;
  const base = `/c/${slug}/campanhas/artes`;
  return (
    <div className="flex flex-col gap-5">
      <ArtTabs slug={slug} active="artes" />
      <Notice message={aviso} />
      {expiring.length > 0 && (
        <p className="rounded-xl border border-dashed border-warn/50 bg-warn-soft px-4 py-3 text-sm text-warn">
          {expiring.length} {plural(expiring.length, "foto", "fotos")} que nenhuma arte ou modelo usa {plural(expiring.length, "será apagada", "serão apagadas")} automaticamente nos próximos dias (fotos sem uso há mais de {ORPHAN_DELETE_DAYS} dias liberam espaço). Para guardar uma, use-a numa arte.
        </p>
      )}
      {!brand.custom && (
        <p className="flex items-start gap-1.5 rounded-xl border border-dashed border-line bg-surface px-4 py-3 text-sm text-muted">
          <PaletteIcon />
          <span>As artes saem nas cores do Naya.ia, com o nome e o telefone da empresa ({brand.name}{brand.whatsapp ? ` · ${brand.whatsapp}` : ""}). O kit da marca de cada empresa (logo, cores e fontes) chega em breve.{" "}
          <Link href={`/c/${slug}/configuracoes`} className="text-accent hover:underline">Conferir os dados da empresa</Link></span>
        </p>
      )}
      <Card title="Nova arte">
        <ArtCreateForm slug={slug} />
        <ArtPromptForm slug={slug} />
        <form action={createBlankArt} className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <input type="hidden" name="slug" value={slug} />
          <span className="text-xs text-muted">Já tem a imagem pronta e não quer criar uma arte do zero?</span>
          <button className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm hover:border-accent hover:text-accent"><AttachIcon /> Anexar imagem</button>
        </form>
      </Card>
      <Card title="Suas artes" note={`${arts.length} ${plural(arts.length, "arte", "artes")}${hasMore ? " ou mais" : ""}`}>
        {arts.length ? (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {arts.map((a) => (
              <li key={a.id}>
                <Link href={`${base}/${a.id}`} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-2 hover:border-accent">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${base}/imagem?id=${a.id}&f=quadrado&v=${Date.parse(a.updated_at)}`} alt={a.title} loading="lazy" className="aspect-square w-full rounded-lg bg-ground object-cover" />
                  <span className="line-clamp-2 text-sm font-medium">{a.title}</span>
                  <span className="text-[11px] text-muted">{(a.placements as PlacementKey[]).map((p) => PLACEMENTS[p]?.label).filter(Boolean).join(" · ")}</span>
                  <span className="text-[11px] text-muted">{a.created_by_name} · {day(a.created_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Nenhuma arte ainda. Faça o primeiro pedido acima.</p>}
        {hasMore && limit < 240 && <Link href={`${base}?n=${limit + 24}`} className="mt-4 inline-block rounded-lg border border-line px-4 py-1.5 text-sm hover:border-accent hover:text-accent">Ver mais artes</Link>}
      </Card>
    </div>
  );
}
