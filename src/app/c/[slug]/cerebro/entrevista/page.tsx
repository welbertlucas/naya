import Link from "next/link";
import { BrainInterview } from "@/components/brain-interview";
import { TrainTabs } from "@/components/train-tabs";
import { Card } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { aiRuntime } from "@/lib/reply-data";

// Treinar → Entrevista: o jeito mais fácil de preencher o Cérebro. Mesmas perguntas de "Dados do negócio", em forma de conversa.
export default async function BrainInterviewPage({ params }: PageProps<"/c/[slug]/cerebro/entrevista">) {
  const { slug } = await params;
  const client = await getClientBySlug(slug);
  const [perms, ai] = await Promise.all([myPerms(client.id), aiRuntime(client.id)]);
  if (!hasPerm(perms, "cerebro")) {
    return <Card><p className="text-sm text-muted">A entrevista preenche o Cérebro, então precisa da permissão “Cérebro da IA”. Você pode consultar as respostas no <Link href={`/c/${slug}/cerebro/questionario`} className="text-accent hover:underline">Questionário</Link>.</p></Card>;
  }
  return (
    <div className="flex flex-col gap-4">
      <TrainTabs slug={slug} active="entrevista" />
      <Card title="Entrevista com a Naya" note="Ela pergunta, você responde do seu jeito e aprova antes de salvar">
        <BrainInterview slug={slug} hasAI={ai.chain.length > 0 && ai.underBudget} />
      </Card>
    </div>
  );
}
