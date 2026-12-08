import { PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

// Relatórios: o dono e os perfis com a permissão "relatorios".
export default async function ReportsLayout({ children, params }: LayoutProps<"/c/[slug]/relatorios">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const allowed = hasPerm(await myPerms(client.id), "relatorios");
  return (
    <div className="flex flex-col gap-5">
      <div className="print:hidden"><PageHeader eyebrow={client.name} title="Relatórios" /></div>
      {allowed ? children : (
        <p className="rounded-xl border border-line bg-surface p-5 text-sm text-muted">O seu perfil não tem acesso aos relatórios. Se precisar, peça ao dono do negócio para liberar em Configurações › Usuários e permissões.</p>
      )}
    </div>
  );
}
