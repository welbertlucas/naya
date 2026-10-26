import { Card, PageHeader } from "@/components/ui";
import { OnboardingView } from "@/components/onboarding-view";
import { getClientBySlug } from "@/lib/data";
import { formAcknowledge, formAnswer, formApply, formDecide, formDecideBulk, formGenerate, formGrant, formRevoke, formSaveBlock, formStart, onboardingView } from "./actions";

// Onboarding inteligente: a tela. Nenhum menu leva aqui ainda; só funciona depois da migration 20261214000015 (antes dela, a visão responde "indisponível").
export default async function OnboardingPage({ params, searchParams }: PageProps<"/c/[slug]/onboarding">) {
  const { slug } = await params;
  const { aviso, pagina } = await searchParams;
  const client = await getClientBySlug(slug);
  const view = await onboardingView(slug, typeof pagina === "string" ? pagina : undefined);
  if ("ok" in view) return <div className="flex flex-col gap-5"><PageHeader eyebrow={client.name} title="Onboarding inteligente" /><Card><p className="text-sm text-muted">{view.error}</p></Card></div>;
  return <OnboardingView slug={slug} clientName={client.name} view={view} aviso={typeof aviso === "string" ? aviso : undefined}
    actions={{ start: formStart, acknowledge: formAcknowledge, answer: formAnswer, saveBlock: formSaveBlock, generate: formGenerate, decide: formDecide, decideBulk: formDecideBulk, apply: formApply, grant: formGrant, revoke: formRevoke }} />;
}
