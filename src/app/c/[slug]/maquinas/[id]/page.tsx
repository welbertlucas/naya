import Link from "next/link";
import { notFound } from "next/navigation";
import { saveAusenciaDias, saveAutomationSurvey, toggleAutomation } from "../actions";
import { CustomMachine } from "./custom";
import { AutomationTextField } from "@/components/automation-text-field";
import { ConfirmacaoMessageField } from "@/components/confirmacao-message-field";
import { resolveConfirmacaoText } from "@/lib/confirmacao-chat-rules";
import { FollowUpForm } from "@/components/follow-up-form";
import { buttonClass, Card, ghostButtonClass, inputClass, NoAccess, Notice, PageHeader, Pill } from "@/components/ui";
import { AUTOMATION_INFO, summarizeRuns } from "@/lib/automacoes-board";
import { channelName } from "@/lib/channels";
import { followUpStepsFromDb } from "@/lib/follow-up-rules";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { daysAgoIso } from "@/lib/period";
import { createClient } from "@/lib/supabase/server";
import { AUSENCIA, ausenciaDays } from "@/lib/evo/ausencia";
import { AGENDA_OFF_MESSAGE, machineNeedsAgenda } from "@/lib/maquinas-rules";
import { isModuleOff, permBlockedByModule } from "@/lib/module-access-data";
import { plural } from "@/lib/format";

const RUN_LABEL: Record<string, { label: string; tone: "ok" | "muted" | "warn" | "brand" }> = {
  enviado: { label: "Enviada", tone: "ok" }, concluido: { label: "Concluída", tone: "ok" }, agendado: { label: "Na fila", tone: "brand" }, processando: { label: "Processando", tone: "brand" },
  pulado: { label: "Pulada", tone: "warn" }, cancelado: { label: "Cancelada", tone: "muted" }, falhou: { label: "Falhou", tone: "warn" },
  fora_da_janela: { label: "Fora da janela de 24h", tone: "warn" }, envio_incerto: { label: "Envio incerto", tone: "warn" },
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "—");

// Uma máquina: estado, mensagem, (no NPS) qual pesquisa enviar e os últimos envios com o motivo de cada um.
export default async function MaquinaPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas/[id]">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "automacoes")) return <NoAccess area="Máquinas" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createClient();
  const { data: a } = await supabase.from("automations").select("id, kind, active, steps, survey_id, managed, stop_when, cooldown_days").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (a?.kind === "personalizada") return (await CustomMachine({ slug, clientId: client.id, id, aviso: typeof aviso === "string" ? aviso : undefined })) ?? notFound();
  const info = a ? AUTOMATION_INFO[a.kind] : undefined;
  // Só as máquinas de sistema (managed) têm esta página: uma linha antiga de demonstração do mesmo tipo (managed = false) não abre aqui.
  if (!a || !info || !a.managed) notFound();
  const since = daysAgoIso(30);
  const [{ data: stats }, { data: runs }, { data: surveys }] = await Promise.all([
    supabase.rpc("automation_stats", { target: client.id, since }),
    supabase.from("automation_runs").select("id, status, due_at, sent_at, reason, contacts:contacts!automation_runs_contact_id_fkey(name), conversations:conversations!automation_runs_conversation_id_fkey(channels:channels!conversations_channel_id_fkey(kind))").eq("automation_id", id).order("created_at", { ascending: false }).limit(12),
    a.kind === "nps" ? supabase.from("surveys").select("id, name, mode").eq("client_id", client.id).eq("status", "ativa").order("name") : Promise.resolve({ data: [] as { id: string; name: string; mode: string }[] }),
  ]);
  const s = summarizeRuns(((stats ?? []) as { automation_id: string; status: string; n: number }[]).filter((x) => x.automation_id === id));
  const storedText = (a.steps as { text?: string }[] | null)?.[0]?.text ?? "";
  const text = a.kind === "confirmacao" ? resolveConfirmacaoText(storedText) : storedText; // o que o cliente recebe: sem personalização, o texto padrão (igual a Configurações → Conversas)
  const always = a.kind === "falta_deteccao";
  const listOnly = a.kind === "cobranca_evo"; // não envia: monta a lista de Cobranças
  const blocked = machineNeedsAgenda(a) && (await isModuleOff(client.id, "agenda", "ui:maquinas")); // M6: a página abre (link antigo), mas sem ligar
  const back = `/${id}`;
  const chosen = (surveys ?? []).find((x) => x.id === a.survey_id);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader crumbs={[{ label: "Máquinas", href: `/c/${slug}/maquinas` }, { label: info.name }]} title={info.name}
        actions={always || blocked ? undefined : (
          <div className="flex gap-2">
            {(info.editable || a.kind === "lead_sem_agendamento") && <a href="#mensagem" className={ghostButtonClass}>Editar</a>}
            <form action={toggleAutomation}>
              <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={a.id} /><input type="hidden" name="back" value={back} />
              <input type="hidden" name="active" value={String(!a.active)} />
              <button className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:bg-ground">{a.active ? "Desligar" : "Ligar"}</button>
            </form>
          </div>
        )} />
      <Notice message={aviso} />
      {blocked && <Notice tone="warn">{AGENDA_OFF_MESSAGE} Ela não envia nada enquanto a Agenda estiver desligada e não aparece no quadro.</Notice>}

      <Card title="Como funciona">
        <div className="flex items-center gap-2 text-sm">
          <span className={`size-2.5 rounded-full ${a.active ? "bg-ok" : "bg-muted"}`} />
          <span>{always ? "Sempre ligada" : a.active ? "Ligada" : "Desligada"}</span>
        </div>
        <p className="text-sm text-muted">{info.description}</p>
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-muted">Quando começa</dt><dd>{info.trigger}</dd></div>
          <div><dt className="text-xs text-muted">Por onde sai</dt><dd>{info.channel}</dd></div>
          <div><dt className="text-xs text-muted">Quando manda</dt><dd>{info.timing}</dd></div>
        </dl>
        <p className="text-xs text-muted">Quando começa, por onde sai e quando manda são regras fixas das máquinas de sistema (a Naya as cumpre no banco, do mesmo jeito para toda empresa).{info.editable ? " O que você edita aqui é a mensagem." : ""}</p>
        <p className="text-xs text-muted">
          {listOnly ? <>A lista fica em <Link href={`/c/${slug}/maquinas/cobrancas`} className="text-accent hover:underline">Máquinas › Cobranças</Link>. O conector do EVO fica em Configurações › Integrações: desligar o conector para a leitura inteira; desligar esta máquina só para a lista.</> : <>
          Últimos 30 dias: {always ? `${s.done} ${plural(s.done, "falta corrigida", "faltas corrigidas")}` : `${s.sent} ${plural(s.sent, "enviada", "enviadas")}, ${s.skipped} ${plural(s.skipped, "pulada", "puladas")}, ${s.failed} com falha, ${s.queued} na fila${s.outsideWindow ? `, ${s.outsideWindow} fora da janela de 24h` : ""}${s.uncertain ? `, ${s.uncertain} com envio incerto` : ""}`}.
          </>}
        </p>
      </Card>


      {info.editable && (
        <Card id="mensagem" title="Mensagem" note="vale para os próximos envios, inclusive os que já estão na fila">
          {a.kind === "confirmacao"
            ? <ConfirmacaoMessageField slug={slug} id={a.id} text={text} back={back} />
            : <AutomationTextField slug={slug} id={a.id} kind={a.kind} text={text} variables={info.variables} back={back} />}
        </Card>
      )}

      {a.kind === "ativos_sem_passagem" && (
        <Card id="dias" title="Quantos dias sem passagem" note={`de ${AUSENCIA.minDays} a ${AUSENCIA.maxDays} dias; vale para as próximas ausências`}>
          <form action={saveAusenciaDias} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={a.id} /><input type="hidden" name="back" value={back} />
            <label className="flex flex-col gap-1 text-xs text-muted">Dias sem passar na catraca
              <input name="days" type="number" min={AUSENCIA.minDays} max={AUSENCIA.maxDays} required defaultValue={ausenciaDays(a.steps)} className={`${inputClass} w-28`} />
            </label>
            <button className={buttonClass}>Salvar</button>
          </form>
          <ul className="mt-3 flex list-disc flex-col gap-1 pl-5 text-xs text-muted">
            <li>Só alunos <b>ativos</b> no EVO. Uma mensagem por ausência: só volta a valer depois que o aluno passar na catraca de novo.</li>
            <li>Ligar a máquina não manda para quem já estava ausente: só recebe quem completar os dias depois do dia em que ela foi ligada.</li>
            <li>Sai no horário de funcionamento e fora do silêncio, uma mensagem a cada 20 a 40 segundos e no máximo 100 por dia, pelo WhatsApp por QR.</li>
            <li>Quem pediu para sair não recebe. Se o aluno responder, a Naya segue a conversa.</li>
          </ul>
        </Card>
      )}

      {a.kind === "lead_sem_agendamento" && (
        <Card id="mensagem" title="Dias e mensagens" note="os dias começam a contar quando a conversa é encerrada; o padrão é 1, 3 e 7">
          <FollowUpForm slug={slug} id={a.id} steps={followUpStepsFromDb(a.steps)} stopWhen={(a.stop_when as string[] | null) ?? []} cooldownDays={(a.cooldown_days as number | null) ?? null} />
        </Card>
      )}

      {a.kind === "nps" && (
        <Card title="Qual pesquisa enviar" note="cada cliente recebe um link individual">
          <form action={saveAutomationSurvey} className="flex flex-col gap-3">
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={a.id} /><input type="hidden" name="back" value={back} />
            <label className="flex flex-col gap-1 text-xs text-muted">Pesquisa
              <select name="survey_id" defaultValue={chosen ? a.survey_id ?? "" : ""} className={`${inputClass} max-w-md`}>
                <option value="">NPS Padrão (nota de 0 a 10 + pontos de contato)</option>
                {(surveys ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}{x.mode === "anonima" ? " (anônima)" : ""}</option>)}
              </select>
            </label>
            {a.survey_id && !chosen && <p className="text-xs text-warn">A pesquisa escolhida não está mais ativa. Enquanto isso, os envios são pulados. Escolha outra ou volte ao NPS Padrão.</p>}
            <p className="text-xs text-muted">
              O NPS Padrão é configurado em <Link href={`/c/${slug}/nps/pesquisas`} className="text-accent hover:underline">Satisfação › Pesquisas</Link> (pontos de contato em Configurações › Atendimento).
              Para enviar outra pesquisa, crie e publique ela lá: só as ativas aparecem aqui.
            </p>
            <button className={`${buttonClass} self-start`}>Salvar pesquisa</button>
          </form>
        </Card>
      )}

      {!listOnly && <Card title="Últimos envios">
        {(runs ?? []).length === 0 ? <p className="text-sm text-muted">Nenhum envio ainda.</p> : (
          <ul className="divide-y divide-line text-sm">
            {(runs ?? []).map((r) => {
              const st = RUN_LABEL[r.status] ?? { label: r.status, tone: "muted" as const };
              const contact = (r.contacts as unknown as { name: string | null } | null)?.name ?? "Contato";
              const kind = (r.conversations as unknown as { channels: { kind: string } | null } | null)?.channels?.kind;
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <Pill tone={st.tone}>{st.label}</Pill>
                  <span className="font-medium">{contact}</span>
                  {kind && <span className="text-xs text-muted">· {channelName(kind) ?? kind}</span>}
                  <span className="text-xs text-muted">{r.sent_at ? `enviada ${when(r.sent_at)}` : `prevista ${when(r.due_at)}`}</span>
                  {r.reason && <span className="text-xs text-muted">— {r.reason}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>}
    </div>
  );
}
