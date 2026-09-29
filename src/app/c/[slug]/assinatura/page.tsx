import { Card, NoAccess, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";

const PLAN: Record<string, { label: string; className: string }> = {
  teste: { label: "Piloto (grátis)", className: "bg-accent-soft text-accent-ink" },
  essencial: { label: "Essencial", className: "bg-ok-soft text-ok" },
  completo: { label: "Completo", className: "bg-ok-soft text-ok" },
};

// Assinatura da Naya.ia. Enquanto não há cliente pagante, é só informativo (o piloto é grátis).
export default async function BillingPage({ params }: PageProps<"/c/[slug]/assinatura">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "configuracoes")) return <NoAccess area="Assinatura" />;
  const st = PLAN[client.plan] ?? PLAN.teste;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Assinatura e faturas" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Seu plano">
          <div className="flex flex-col gap-2 text-sm">
            <span className="flex items-center justify-between"><span className="text-muted">Plano</span><b>Naya.ia</b></span>
            <span className="flex items-center justify-between"><span className="text-muted">Situação</span><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.className}`}>{st.label}</span></span>
          </div>
          <p className="mt-2 text-xs text-muted">{client.plan === "teste" ? "Enquanto durar o piloto, não há cobrança nenhuma." : "Fale com a equipe para conferir os detalhes do seu plano."}</p>
        </Card>
        <Card title="Faturas">
          <p className="text-sm text-muted">Sem cobrança durante o piloto: não há fatura para mostrar ainda.</p>
          <p className="text-sm text-muted">Quando a Naya.ia passar a ser paga, o valor mensal, o pagamento online e as notas fiscais aparecem aqui.</p>
        </Card>
      </div>
    </div>
  );
}
