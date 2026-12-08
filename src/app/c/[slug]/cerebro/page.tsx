import Link from "next/link";
import { BrainOrbit } from "@/components/brain-orbit";
import { undoBrainChange } from "./actions";
import { ReplySimulator } from "@/components/brain-client";
import { Card, Notice } from "@/components/ui";
import { SECTIONS } from "@/lib/brain";
import { loadBrain } from "@/lib/brain-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { brainMaturity } from "@/lib/metrics";
import { createClient } from "@/lib/supabase/server";
import { OnboardingNotice } from "@/components/onboarding-notice";
import { onboardingNoticeFor } from "../onboarding/actions";
import { plural } from "@/lib/format";

const when = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });

// Visão geral do Cérebro (como no Motriz). A nota vem da função brain_maturity do banco.
export default async function BrainOverview({ params, searchParams }: PageProps<"/c/[slug]/cerebro">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  const [brain, m, { data: ai }, perms] = await Promise.all([
    loadBrain(client.id), brainMaturity(client.id),
    (await createClient()).from("ai_settings").select("chat_provider").eq("client_id", client.id).maybeSingle(),
    myPerms(client.id),
  ]);
  const canEdit = hasPerm(perms, "cerebro");
  const answered = new Set(m.answered ?? []);
  const base = `/c/${slug}/cerebro`;
  const hasAI = !!ai && ai.chat_provider !== "sistema";
  const onboarding = await onboardingNoticeFor(slug); // só o dono; nunca derruba a página

  return (
    <div className="flex flex-col gap-4">
      <Notice message={aviso} />
      <OnboardingNotice slug={slug} state={onboarding} where="cerebro" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.3fr]">
        <Card>
          <BrainOrbit score={m.score} />
          <p className="text-center">
            <span className="font-display text-2xl font-bold text-accent">{m.score}%</span>
            <span className="ml-2 text-sm text-muted">é o quanto a Naya já conhece a empresa</span>
          </p>
          <p className="text-center text-sm text-muted">
            {m.score >= 85 ? "A Naya conhece bem a empresa. Mantenha preços e políticas em dia." : m.score >= 50 ? "Bom começo. Complete os itens ao lado para a Naya errar menos." : "A Naya ainda sabe pouco. Comece pela entrevista: ela pergunta e você responde, uns 15 minutos."}
          </p>
          {m.score < 85 && <Link href={`${base}/entrevista`} className="self-center rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">{m.score === 0 ? "Começar a entrevista" : "Continuar a entrevista"}</Link>}
        </Card>
        <Card title="O que a Naya já sabe">
          <ul className="flex flex-col gap-2.5 text-sm">
            {SECTIONS.map((s) => {
              const got = s.questions.filter((q) => answered.has(q.key)).length;
              return (
                <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_7rem_auto] items-center gap-3">
                  <Link href={`${base}/questionario?etapa=${s.key}`} className="truncate hover:underline">{s.title}</Link>
                  <span className="h-2 rounded bg-ground"><span className={`block h-2 rounded ${got === s.questions.length ? "bg-ok" : "bg-accent"}`} style={{ width: `${(got / s.questions.length) * 100}%` }} /></span>
                  <span className="text-right text-xs text-muted tabular-nums">{got}/{s.questions.length}</span>
                </li>
              );
            })}
            <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-t border-line pt-2.5"><Link href={`${base}/documentos`} className="hover:underline">Documentos em uso</Link><span className="text-xs text-muted">{m.documents}</span></li>
            <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-3"><Link href={`${base}/perguntas`} className="hover:underline">Perguntas e respostas aprovadas</Link><span className="text-xs text-muted">{m.faqs}{m.pending ? ` · ${m.pending} para ensinar` : ""}</span></li>
            <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-3"><span>Serviços e preços (do catálogo)</span><span className="text-xs text-muted">{m.offerings}</span></li>
            <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-3"><span>Profissionais</span><span className="text-xs text-muted">{m.professionals}</span></li>
          </ul>
          {m.next_steps.length > 0 && (
            <div className="flex flex-col gap-1.5 border-t border-line pt-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted">Próximos passos</span>
              {m.next_steps.map((q) => {
                const section = SECTIONS.find((s) => s.questions.some((x) => x.label === q));
                return <Link key={q} href={`${base}/questionario?etapa=${section?.key ?? ""}`} className="text-sm text-accent hover:underline">{q} {section && <span className="text-xs text-muted">({section.title})</span>}</Link>;
              })}
            </div>
          )}
          {m.pending > 0 && <Link href={`${base}/aprendizado`} className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">{m.pending} {plural(m.pending, "pergunta", "perguntas")} que a Naya não soube responder esperando você</Link>}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.3fr_1fr]">
        <Card title="Simulador: converse como se fosse um cliente" note="Cérebro › IA › menu">
          <ReplySimulator slug={slug} hasAI={hasAI} clientId={client.id} />
        </Card>
        <Card title="Últimas mudanças">
          <ul className="flex flex-col gap-1.5 text-sm">
            {brain.log.slice(0, 8).map((l) => (
              <li key={l.id} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-xs text-muted">{when(l.created_at)}</span>
                <span>{l.detail ?? l.action}</span>
                {l.by_name && <span className="text-xs text-muted">· {l.by_name}</span>}
                {canEdit && ["criou", "alterou", "apagou"].includes(l.action) && (
                  <form action={undoBrainChange} className="ml-auto"><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={l.id} />
                    <button className="text-xs text-muted hover:text-accent" title="Volta para como estava antes desta mudança">desfazer</button></form>
                )}
              </li>
            ))}
            {brain.log.length === 0 && <li className="text-muted">Nenhuma mudança ainda.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}
