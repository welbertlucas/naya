import Link from "next/link";
import { AUTOMATION_INFO, BOARD_LAYERS, BOARD_ORDER, COMING_SOON, summarizeRuns } from "@/lib/automacoes-board";
import { ChannelDelivery } from "@/components/channel-delivery";
import { NoAccess, Notice, PageHeader } from "@/components/ui";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { daysAgoIso } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";

type Row = { id: string; kind: string; active: boolean; steps: { text?: string }[] | null; survey_id: string | null };
type Stat = { automation_id: string; status: string; n: number };

// Automações como "máquinas": quadro por etapa da jornada do cliente, com o estado e os números de cada uma.
// As automações são as de sistema (cada uma com gatilho e processador próprios); a edição fica na página de cada uma.
export default async function MaquinasPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas">) {
  const { slug } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" />;
  const supabase = await createClient();
  const since = daysAgoIso(30);
  const [{ data: rows }, { data: stats }, { data: channels }] = await Promise.all([
    supabase.from("automations").select("id, kind, active, steps, survey_id").eq("client_id", client.id).eq("managed", true),
    supabase.rpc("automation_stats", { target: client.id, since }),
    supabase.from("channels").select("kind, name, status").eq("client_id", client.id),
  ]);
  const byKind = new Map(((rows ?? []) as Row[]).map((r) => [r.kind, r]));
  const statsOf = (id: string) => summarizeRuns(((stats ?? []) as Stat[]).filter((s) => s.automation_id === id));
  const all = summarizeRuns((stats ?? []) as Stat[]);
  const on = BOARD_ORDER.filter((k) => byKind.get(k)?.active).length;
  let n = 0;
  const numbered = new Map<string, number>(BOARD_ORDER.map((k) => [k, ++n]));
  const base = `/c/${slug}/maquinas`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Máquinas" subtitle="Rotinas que a Naya executa sozinha, organizadas pela jornada do cliente." />
      <Notice message={aviso} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Ligadas", `${on}`, `de ${BOARD_ORDER.length} máquinas`],
          ["Enviadas (30 dias)", `${all.sent}`, "mensagens"],
          ["Puladas (30 dias)", `${all.skipped}`, "regras como descadastro e limite de frequência"],
          ["Com falha (30 dias)", `${all.failed}`, all.failed ? "veja o motivo em cada máquina" : "nenhuma"],
        ].map(([label, value, note]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-4">
            <span className="text-sm text-muted">{label}</span>
            <div className="font-display text-2xl font-bold tabular-nums">{value}</div>
            <span className="text-xs text-muted">{note}</span>
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
        <div>
          <h2 className="font-display text-lg font-bold">Por onde as máquinas enviam</h2>
          <p className="text-sm text-muted">Cada mensagem sai pelo canal da conversa do cliente (Telegram, WhatsApp, chat do site…), nunca por um canal fixo. O canal de cada máquina aparece no cartão dela.</p>
        </div>
        <ChannelDelivery channels={channels ?? []} />
      </section>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
        {BOARD_LAYERS.map((layer) => (
          <section key={layer.key} className="flex flex-col gap-2 rounded-2xl bg-ground/70 p-3">
            <header className="px-1">
              <span className="font-mono text-xs text-accent">{layer.n}</span>
              <h2 className="font-display text-lg font-bold">{layer.title}</h2>
              <p className="text-xs text-muted">{layer.text}</p>
            </header>
            {BOARD_ORDER.filter((k) => AUTOMATION_INFO[k].layer === layer.key).map((kind) => {
              const info = AUTOMATION_INFO[kind];
              const a = byKind.get(kind);
              if (!a) return (
                <div key={kind} className="rounded-xl border border-dashed border-line p-3 text-sm">
                  <div className="font-medium">{info.name}</div>
                  <div className="text-xs text-muted">Ainda não criada para esta empresa.</div>
                </div>
              );
              const s = statsOf(a.id);
              const always = kind === "falta_deteccao";
              return (
                <Link key={kind} href={`${base}/${a.id}`} className={`flex flex-col gap-1.5 rounded-xl border bg-surface p-3 text-sm shadow-sm hover:border-accent ${a.active ? "border-accent/40" : "border-line"}`}>
                  <span className="flex items-center justify-between">
                    <span className="grid size-6 place-items-center rounded-full bg-accent text-xs font-bold text-white">{numbered.get(kind)}</span>
                    <span className={`flex items-center gap-1 text-xs ${a.active ? "text-ok" : "text-muted"}`}>
                      <span className={`size-1.5 rounded-full ${a.active ? "bg-ok animate-pulse" : "bg-muted"}`} />{always ? "sempre ligada" : a.active ? "ligada" : "desligada"}
                    </span>
                  </span>
                  <span className="font-medium">{info.name}</span>
                  <span className="text-xs text-muted">{info.trigger}</span>
                  <span className="text-xs text-muted">{info.timing}</span>
                  <span className="text-xs text-muted">Canal: {info.channel.charAt(0).toLowerCase() + info.channel.slice(1)}</span>
                  {kind === "nps" && <span className="text-xs text-muted">Envia: {a.survey_id ? "pesquisa escolhida" : "NPS Padrão"}</span>}
                  <span className="mt-1 grid grid-cols-3 gap-1 border-t border-line pt-1.5 text-center text-[11px]">
                    {always
                      ? <span className="col-span-3"><b className="block text-sm">{s.done}</b>faltas corrigidas (30 dias)</span>
                      : <>
                        <span><b className="block text-sm">{s.sent}</b>enviadas</span>
                        <span><b className="block text-sm">{s.skipped}</b>puladas</span>
                        <span><b className={`block text-sm ${s.failed ? "text-bad" : ""}`}>{s.failed}</b>falhas</span>
                      </>}
                  </span>
                </Link>
              );
            })}
            {COMING_SOON.filter((c) => c.layer === layer.key).map((c) => (
              <div key={c.name} className="flex flex-col gap-1 rounded-xl border border-dashed border-line p-3 text-sm">
                <span className="text-xs text-muted">em breve</span>
                <span className="font-medium">{c.name}</span>
                <span className="text-xs text-muted">{c.text}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
