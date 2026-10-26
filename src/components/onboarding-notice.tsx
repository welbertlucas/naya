import Link from "next/link";
import { buttonClass, ghostButtonClass } from "@/components/ui";
import type { NoticeState } from "@/lib/onboarding-service";

// Lembrete do onboarding inteligente para o DONO. No painel aparece só quando falta fazer algo (começar, continuar, revisar); no Cérebro também mostra "Atualizar" depois de concluído.
// Componente de apresentação: recebe o estado pronto (a página o busca) e não grava nada.
export function OnboardingNotice({ slug, state, where }: { slug: string; state: NoticeState | null; where: "painel" | "cerebro" }) {
  if (!state) return null;
  if (state.kind === "applied" && where === "painel") return null;
  const href = `/c/${slug}/onboarding`;
  const box = "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3";
  if (state.kind === "applied") {
    return (
      <div className={box} role="status">
        <p className="text-sm"><strong className="font-medium">Onboarding inteligente aplicado</strong> em {new Date(state.at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. Mudou algo na academia? Dá para atualizar: nada do que já está no Cérebro é sobrescrito sem a sua escolha.</p>
        <Link href={href} className={ghostButtonClass}>Atualizar o onboarding</Link>
      </div>
    );
  }
  const text = state.kind === "start"
    ? "Responda sobre a sua academia e a Naya prepara o conhecimento dela. Leva poucos minutos e você revisa tudo antes de aplicar."
    : state.kind === "review"
      ? `A proposta está pronta para revisar: ${state.decided} de ${state.total} itens decididos.`
      : `Você está na etapa ${state.step} de ${state.steps} (${state.stepTitle}) · ${state.done} de ${state.total} perguntas respondidas.`;
  const title = state.kind === "start" ? "Comece o onboarding inteligente" : state.kind === "review" ? "Revise a proposta do onboarding" : "Continue o seu onboarding inteligente";
  const action = state.kind === "start" ? "Começar" : state.kind === "review" ? "Revisar" : "Continuar";
  return (
    <div className={box} role="status">
      <p className="text-sm"><strong className="font-medium">{title}.</strong> {text}</p>
      <Link href={href} className={buttonClass}>{action}</Link>
    </div>
  );
}
