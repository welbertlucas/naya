import { createQuestionnaire } from "../actions";
import { Card, Field, NoAccess, Notice, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { LEGAL_REVIEW_NOTE } from "@/lib/questionnaire-rules";
import { permBlockedByModule } from "@/lib/module-access-data";

export const metadata = { title: "Novo questionário" };

export default async function NewQuestionnaire({ params, searchParams }: PageProps<"/c/[slug]/questionarios/novo">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "questionarios")) return <NoAccess area="Questionários" moduleOff={await permBlockedByModule(client.id, "questionarios", "tela")} />;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Questionários", href: `/c/${slug}/questionarios` }, { label: "Novo" }]} title="Novo questionário" subtitle="Você monta as perguntas na próxima tela e só publica quando estiver pronto." />
      <Notice message={typeof aviso === "string" ? aviso : undefined} />
      <Card>
        <form action={createQuestionnaire} className="flex max-w-xl flex-col gap-3">
          <input type="hidden" name="slug" value={slug} />
          <Field label="Nome (só a equipe vê)"><input name="name" required maxLength={120} placeholder="Ex.: PAR-Q, Ficha cadastral, Anamnese" className={`${inputClass} w-full`} /></Field>
          <Field label="Descrição interna (opcional)"><input name="description" maxLength={500} className={`${inputClass} w-full`} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="required" /> Obrigatório (pode gerar pendência no contato)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="saude" /> Contém dados de saúde (sensíveis)</label>
          <p className="text-xs text-muted">{LEGAL_REVIEW_NOTE}</p>
          <button className={`${buttonClass} self-start`}>Criar e montar as perguntas</button>
        </form>
      </Card>
    </div>
  );
}
