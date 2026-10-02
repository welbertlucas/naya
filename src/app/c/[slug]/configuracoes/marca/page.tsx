import { resetBrandKit } from "./actions";
import { BrandKitForm } from "@/components/brand-kit-form";
import { Notice } from "@/components/ui";
import { getBrand } from "@/lib/brand-kit-data";
import { getClientBySlug } from "@/lib/data";

// Kit da marca: logo, cores, fontes, fotos e contatos, usados nas artes, relatórios e apresentações.
export default async function BrandKitPage({ params, searchParams }: PageProps<"/c/[slug]/configuracoes/marca">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const brand = await getBrand(client.id);
  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      <p className="rounded-xl border border-line bg-accent-soft/50 px-4 py-3 text-sm">
        O kit da marca é usado nas <b>artes</b> (Campanhas), no <b>pôster das pesquisas</b>, nos <b>relatórios e apresentações</b> e nas páginas que seus clientes veem (agendamento, indicação e pesquisa).
        Sem kit, tudo segue o padrão Naya.ia.
      </p>
      <BrandKitForm key={brand.custom ? "kit" : "padrao"} slug={slug} clientId={client.id} brand={brand} companyName={client.name} />
      {brand.custom && (
        <form action={resetBrandKit} className="self-start">
          <input type="hidden" name="slug" value={slug} />
          <button className="text-xs text-muted hover:text-bad hover:underline">Voltar ao padrão Naya.ia</button>
        </form>
      )}
    </div>
  );
}
