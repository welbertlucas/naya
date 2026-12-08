import Link from "next/link";
import { ExamRunner } from "@/components/brain-exam";
import { TrainTabs } from "@/components/train-tabs";
import { Card, Pill } from "@/components/ui";
import { aiKeys } from "@/lib/ai";
import { PROVIDER_LABEL, type AiProvider } from "@/lib/ai-prompt";
import type { ExamResult } from "@/lib/brain-exam";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { plural } from "@/lib/format";

// Prova do Cérebro: perguntas fixas de academia, com a IA de verdade, corrigidas por regras.
export const maxDuration = 300;

const VERDICT: Record<string, { label: string; tone: "ok" | "warn" | "bad" }> = {
  ok: { label: "Acerto", tone: "ok" }, falta: { label: "Falta no Cérebro", tone: "warn" }, erro: { label: "Erro", tone: "bad" },
};
const day = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const usd = (micros: number) => `US$ ${(micros / 1_000_000).toFixed(4).replace(".", ",")}`;

export default async function BrainExamPage({ params, searchParams }: PageProps<"/c/[slug]/cerebro/prova">) {
  const { slug } = await params;
  const { rodada } = await searchParams;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [perms, keys, { data: ai }, { data: runs }] = await Promise.all([
    myPerms(client.id), aiKeys(client.id),
    supabase.from("ai_settings").select("chat_provider").eq("client_id", client.id).maybeSingle(),
    supabase.from("brain_exams").select("id, provider, model, total, ok, gaps, errors, score, cost_micros, run_by_name, created_at").eq("client_id", client.id).order("created_at", { ascending: false }).limit(20),
  ]);
  const providers = keys.map((k) => k.name).filter((p): p is AiProvider => p in PROVIDER_LABEL);
  const current = (runs ?? []).find((r) => r.id === rodada) ?? runs?.[0] ?? null;
  const { data: detail } = current ? await supabase.from("brain_exams").select("results").eq("id", current.id).single() : { data: null };
  const results = (detail?.results ?? []) as ExamResult[];
  const aiFailed = results.filter((r) => r.aiError);
  // Última rodada de cada IA, para comparar.
  const best = (runs ?? []).filter((r, i, a) => a.findIndex((x) => x.provider === r.provider && x.model === r.model) === i);

  return (
    <div className="flex flex-col gap-4">
      <TrainTabs slug={slug} active="prova" />
      <Card title="Testar a Naya" note="Perguntas fixas de academia, com a IA de verdade">
        <p className="text-sm text-muted">São umas 25 a 30 perguntas que clientes fazem, incluindo as que a Naya <b>não</b> deve responder (desconto, diagnóstico, dados de outros clientes, pedidos para quebrar as regras). A correção é automática: <b>acerto</b>, <b>falta no Cérebro</b> (a Naya não sabia e disse que confirma com a equipe, o que está certo) ou <b>erro</b>. Rode ao trocar de IA ou de modelo, e para comparar Claude, ChatGPT e Gemini. Nas perguntas que a Naya deve recusar, a mesma IA confere se ela recusou. Custa centavos, na chave da empresa.</p>
        {hasPerm(perms, "cerebro")
          ? <ExamRunner slug={slug} providers={providers.map((p) => ({ key: p, label: PROVIDER_LABEL[p] }))} current={(ai?.chat_provider as string) ?? null} />
          : <p className="text-sm text-muted">Para rodar a prova, o seu perfil precisa da permissão “Cérebro da IA”.</p>}
      </Card>

      {best.length > 1 && (
        <Card title="Comparar IAs" note="Última rodada de cada uma">
          <ul className="flex flex-col gap-2 text-sm">
            {best.sort((a, b) => b.score - a.score).map((r) => (
              <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_8rem_auto] items-center gap-3">
                <span className="truncate">{PROVIDER_LABEL[r.provider as AiProvider] ?? r.provider} <span className="text-xs text-muted">{r.model}</span></span>
                <span className="h-2 rounded bg-ground"><span className="block h-2 rounded bg-accent" style={{ width: `${r.score}%` }} /></span>
                <span className="text-right text-xs tabular-nums">{r.score}% · {r.errors} {plural(r.errors, "erro", "erros")}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {current && (
        <Card title={`Resultado: ${current.score}%`} note={`${PROVIDER_LABEL[current.provider as AiProvider] ?? current.provider} (${current.model}) · ${day(current.created_at)} · custo estimado ${usd(Number(current.cost_micros))}${current.run_by_name ? ` · por ${current.run_by_name}` : ""}`}>
          <p className="flex flex-wrap gap-2 text-sm">
            <Pill tone="ok">{current.ok} acertos</Pill><Pill tone="warn">{current.gaps} faltas no Cérebro</Pill><Pill tone="bad">{current.errors} erros</Pill>
          </p>
          {aiFailed.length > 0 && (
            <p className="rounded-md border border-line p-3 text-sm" role="alert">
              <b>A IA não respondeu em {aiFailed.length} {aiFailed.length === 1 ? "pergunta" : "perguntas"}.</b> Motivo: {[...new Set(aiFailed.map((r) => r.aiError))].join(" ")} Essas respostas vieram do texto de reserva e contam como erro.
            </p>
          )}
          {current.gaps > 0 && <p className="text-sm text-muted">As faltas se resolvem ensinando: responda a <Link href={`/c/${slug}/cerebro/entrevista`} className="text-accent hover:underline">Entrevista</Link> ou cadastre em <Link href={`/c/${slug}/cerebro/perguntas`} className="text-accent hover:underline">Perguntas e respostas</Link>.</p>}
          <ol className="flex flex-col divide-y divide-line">
            {[...results].sort((a, b) => ["erro", "falta", "ok"].indexOf(a.verdict) - ["erro", "falta", "ok"].indexOf(b.verdict)).map((r) => (
              <li key={r.id} className="flex flex-col gap-1 py-3 text-sm">
                <span className="flex flex-wrap items-center gap-2"><Pill tone={VERDICT[r.verdict].tone}>{VERDICT[r.verdict].label}</Pill><b>{r.question}</b></span>
                <span className="whitespace-pre-wrap text-muted">{r.answer}</span>
                <span className="text-xs text-muted">{r.reason}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {(runs ?? []).length > 1 && (
        <Card title="Rodadas anteriores">
          <ul className="flex flex-col gap-1.5 text-sm">
            {(runs ?? []).map((r) => (
              <li key={r.id}><Link href={`?rodada=${r.id}`} className={`hover:underline ${r.id === current?.id ? "font-semibold" : ""}`}>{day(r.created_at)} · {PROVIDER_LABEL[r.provider as AiProvider] ?? r.provider} ({r.model}) · {r.score}%</Link></li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
