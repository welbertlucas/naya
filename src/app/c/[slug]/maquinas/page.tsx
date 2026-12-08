import Link from "next/link";
import { AUTOMATION_INFO, BOARD_LAYERS, BOARD_OPTIONAL, BOARD_ORDER, layerHasCards, machinesCounter, summarizeRuns } from "@/lib/automacoes-board";
import { Card, ChannelBadge, NoAccess, Notice, PageHeader, ghostButtonClass } from "@/components/ui";
import { EMAIL_MACHINE_MODELS, audienceSummary, isSchedule, scheduleLabel } from "@/lib/email-marketing-rules";
import { MACHINE_TRIGGERS, isMachineTrigger, machineNeedsAgenda, modelsFor } from "@/lib/maquinas-rules";
import { conditionsNeedAgenda } from "@/lib/radar";
import { ausenciaDays } from "@/lib/evo/ausencia";
import { isModuleOff, permBlockedByModule } from "@/lib/module-access-data";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { daysAgoIso } from "@/lib/period";
import { loadChargeList } from "@/lib/dispatch-data";
import { createClient } from "@/lib/supabase/server";
import { toggleAutomation, toggleEmailRequest } from "./actions";
import { EMAIL_REQUEST_MODES, emailRequestMode } from "@/lib/email-request-mode";
import { toggleEmailMachine } from "./email-marketing/actions";
import type { ReactNode } from "react";
import { plural } from "@/lib/format";

type Row = { id: string; kind: string; active: boolean; steps: { text?: string }[] | null; survey_id: string | null };
type Stat = { automation_id: string; status: string; n: number };
type Custom = { id: string; name: string; active: boolean; layer: string; trigger_event: string; channels: string[]; steps: unknown[] | null; archived_at: string | null };
type Email = { id: string; name: string; active: boolean; audience: unknown; schedule: unknown; archived_at: string | null };

const COLS: Record<number, string> = { 1: "xl:grid-cols-1 xl:max-w-xl", 2: "xl:grid-cols-2", 3: "xl:grid-cols-3", 4: "xl:grid-cols-4", 5: "xl:grid-cols-3 2xl:grid-cols-5" };
// Sem tela de gerenciamento própria (rodam sozinhas): o resto tem uma ação "Editar" que leva para o que dá para mudar.
// Camadas antigas, sem coluna própria: as máquinas que as usam aparecem em "Relacionamento" (chave depois).
const LEGACY_LAYERS = new Set(["relacionamento", "integracoes"]);
const EDITABLE_SYSTEM = new Set(["confirmacao", "lembrete", "encerramento", "nps", "lead_sem_agendamento", "ativos_sem_passagem"]);

// Máquinas, no mesmo desenho do Motriz: as camadas lado a lado, cada máquina num cartão (estado, nome, quando começa, como
// manda e os números), os modelos prontos da camada logo abaixo das máquinas e, no fim da página, "Criar uma máquina do zero".
// As rotinas por evento (de sistema e criadas por você) e as máquinas "para um público" vivem no mesmo quadro.
// ?filtro=email | jornada | arquivadas continua valendo (links antigos e "Ver arquivadas").
export default async function MaquinasPage({ params, searchParams }: PageProps<"/c/[slug]/maquinas">) {
  const { slug } = await params;
  const { aviso, filtro } = await searchParams;
  const filter = filtro === "email" || filtro === "jornada" || filtro === "arquivadas" ? filtro : "todas";
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "automacoes")) return <NoAccess area="Máquinas" moduleOff={await permBlockedByModule(client.id, "automacoes", "tela")} />;
  const supabase = await createClient();
  const agendaOff = await isModuleOff(client.id, "agenda", "ui:maquinas"); // M6: sem a Agenda, o que depende dela some ou fica sem botão de ligar
  const since = daysAgoIso(30);
  const [{ data: rows }, { data: stats }, { data: customRows }, { data: emailRows }, { data: leadRow }] = await Promise.all([
    supabase.from("automations").select("id, kind, active, steps, survey_id").eq("client_id", client.id).eq("managed", true),
    supabase.rpc("automation_stats", { target: client.id, since }),
    supabase.from("automations").select("id, name, active, layer, trigger_event, channels, steps, archived_at").eq("client_id", client.id).eq("kind", "personalizada").order("created_at"),
    supabase.from("automations").select("id, name, active, audience, schedule, archived_at").eq("client_id", client.id).eq("kind", "email_marketing").is("campaign_id", null).order("created_at"), // M1: as máquinas que as campanhas de e-mail criam ficam em Campanhas
    supabase.from("client_settings").select("lead_email_enabled, lead_email_required").eq("client_id", client.id).maybeSingle(), // Cadastro do e-mail do contato (cartão da camada Primeiro atendimento)
  ]);
  const customs = (customRows ?? []) as Custom[];
  const emails = (emailRows ?? []) as Email[];
  const byKind = new Map(((rows ?? []) as Row[]).map((r) => [r.kind, r]));
  const statsOf = (id: string) => summarizeRuns(((stats ?? []) as Stat[]).filter((s) => s.automation_id === id));
  const all = summarizeRuns((stats ?? []) as Stat[]);
  const liveCustoms = customs.filter((c) => !c.archived_at), liveEmails = emails.filter((m) => !m.archived_at);
  const archived = { customs: customs.filter((c) => c.archived_at), emails: emails.filter((m) => m.archived_at) };
  const archivedCount = archived.customs.length + archived.emails.length;
  // Visível: a cobrança do EVO só com o conector (BOARD_OPTIONAL) e, sem a Agenda, nada do que depende dela (M6).
  const visibleKind = (k: string) => (!BOARD_OPTIONAL.has(k) || byKind.has(k)) && !(agendaOff && machineNeedsAgenda({ kind: k }));
  const blocked = (c: Custom) => agendaOff && machineNeedsAgenda({ kind: "personalizada", trigger_event: c.trigger_event });
  const emailMode = emailRequestMode(leadRow);
  const { on, total } = machinesCounter({
    systemOn: BOARD_ORDER.filter((k) => visibleKind(k) && byKind.get(k)?.active).length, systemShown: BOARD_ORDER.filter(visibleKind).length,
    customsOn: liveCustoms.filter((c) => c.active && !blocked(c)).length, customsShown: liveCustoms.length,
    emailsOn: liveEmails.filter((m) => m.active).length, emailsShown: liveEmails.length,
    cadastroEmailOn: emailMode !== "off", // o cartão "Cadastro do e-mail do contato" também é uma rotina que liga e desliga
  });
  const machineModels = modelsFor(agendaOff);
  const emailModels = agendaOff ? EMAIL_MACHINE_MODELS.filter((m) => !conditionsNeedAgenda(m.filters)) : EMAIL_MACHINE_MODELS;
  const base = `/c/${slug}/maquinas`;
  const layers = BOARD_LAYERS.filter((l) => (filter === "jornada" ? l.key !== "email_marketing" : filter === "email" ? l.key === "email_marketing" : true));

  const state = (active: boolean, label?: string) => (
    <span className={`flex items-center gap-1 text-xs ${active ? "text-ok" : "text-muted"}`}>
      <span className={`size-1.5 rounded-full ${active ? "bg-ok animate-pulse" : "bg-muted"}`} />{label ?? (active ? "ligada" : "desligada")}
    </span>
  );
  const statsLine = (id: string) => {
    const s = statsOf(id);
    if (!s.sent && !s.skipped && !s.failed && !s.outsideWindow && !s.uncertain) return <span className="text-[11px] text-muted">sem envios nos últimos 30 dias</span>;
    return (
      <span className="text-[11px] text-muted">
        <b className="text-ink">{s.sent}</b> enviadas · <b className="text-ink">{s.skipped}</b> puladas · <b className={s.failed ? "text-bad" : "text-ink"}>{s.failed}</b> falhas
        {s.outsideWindow > 0 && <> · <b className="text-ink">{s.outsideWindow}</b> fora da janela de 24h</>}
        {s.uncertain > 0 && <> · <b className="text-bad">{s.uncertain}</b> com envio incerto</>}
      </span>
    );
  };
  // Cartão: o corpo todo abre a máquina; "Editar" é um segundo link, no canto, que leva direto ao formulário.
  // O estado (ligada/desligada) e o interruptor ficam no rodapé do cartão, longe do "Editar".
  const card = (o: { key: string; href: string; edit?: string; toggle?: "system" | "email" | "pedido_email"; id?: string; active: boolean; status?: string; name: string; desc: string; meta?: ReactNode; stats: ReactNode }) => (
    <div key={o.key} className={`relative flex flex-col rounded-xl border bg-surface shadow-sm hover:border-accent ${o.active ? "border-accent/40" : "border-line"}`}>
      <Link href={o.href} className="flex flex-1 flex-col gap-1 px-3 pb-2.5 pt-2.5 text-sm">
        <span className={`font-medium leading-snug ${o.edit ? "pr-12" : ""}`}>{o.name}</span>
        <span className="line-clamp-2 text-xs text-muted">{o.desc}</span>
        {o.meta}
        <span className="mt-0.5">{o.stats}</span>
      </Link>
      {o.edit && <Link href={o.edit} className="absolute right-3 top-2.5 text-xs font-medium text-accent hover:underline">Editar</Link>}
      <div className={`flex items-center justify-between border-t px-3 py-2 ${o.active ? "border-accent/20" : "border-line"}`}>
        {state(o.active, o.status)}
        {o.toggle && o.id && (
          <form action={o.toggle === "email" ? toggleEmailMachine : o.toggle === "pedido_email" ? toggleEmailRequest : toggleAutomation}>
            <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={o.id} />
            <input type="hidden" name="active" value={String(!o.active)} />{o.toggle === "email" && <input type="hidden" name="from" value="quadro" />}
            <button type="submit" role="switch" aria-checked={o.active} aria-label={`${o.active ? "Desligar" : "Ligar"} ${o.name}`} title={o.active ? "Desligar" : "Ligar"}
              className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${o.active ? "bg-ok" : "bg-muted/40"}`}>
              <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-all ${o.active ? "left-[18px]" : "left-0.5"}`} />
            </button>
          </form>
        )}
      </div>
    </div>
  );
  const customCard = (c: Custom) => {
    const steps = c.steps?.length ?? 0;
    return card({
      key: c.id, id: c.id, toggle: c.archived_at || blocked(c) ? undefined : "system", href: `${base}/${c.id}`, edit: c.archived_at ? undefined : `${base}/${c.id}#editar`, active: c.active && !blocked(c), status: c.archived_at ? "arquivada" : blocked(c) ? "precisa da Agenda" : undefined, name: c.name,
      desc: `Quando: ${isMachineTrigger(c.trigger_event) ? MACHINE_TRIGGERS[c.trigger_event].label : c.trigger_event} · ${steps} ${plural(steps, "passo", "passos")}`,
      meta: <span className="flex flex-wrap items-center gap-1.5">{c.channels.map((k) => <ChannelBadge key={k} kind={k} />)}</span>,
      stats: statsLine(c.id),
    });
  };
  const emailCard = (m: Email) => card({
    key: m.id, id: m.id, toggle: m.archived_at ? undefined : "email", href: `${base}/email-marketing/${m.id}`, edit: m.archived_at ? undefined : `${base}/email-marketing/${m.id}#editar`, active: m.active, status: m.archived_at ? "arquivada" : undefined, name: m.name,
    desc: `Público: ${audienceSummary(m.audience)} · ${isSchedule(m.schedule) ? scheduleLabel(m.schedule, client.timezone) : "—"}`,
    meta: <span className="flex flex-wrap items-center gap-1.5"><ChannelBadge kind="email" /></span>,
    stats: statsLine(m.id),
  });

  // Cadastro do e-mail do contato (o antigo "Pedido de e-mail"): não é uma linha de automations, é a configuração do cadastro do cliente. Aparece no quadro como cartão, com o interruptor que liga e desliga o pedido.
  const pedidoEmailCard = filter === "email" ? null : card({
    key: "pedido-email", id: "pedido-email", toggle: "pedido_email", href: `${base}/pedido-email`, edit: `${base}/pedido-email#mensagem`, active: emailMode !== "off", name: "Cadastro do e-mail do contato",
    desc: `Pede o e-mail de quem ainda não tem · ${EMAIL_REQUEST_MODES.find((m) => m.key === (emailMode === "off" ? "inicio" : emailMode))!.label.toLowerCase()}`,
    stats: <span className="text-[11px] text-muted">acontece na conversa; o atendimento só continua com um e-mail válido</span>,
  });

  // Cobranças: a lista de avisos de cobrança para o dono revisar (a tela fica em Máquinas > Cobranças). Não é uma linha de automations nem liga/desliga, então não entra no contador.
  // Só para quem tem permissão de campanhas (a lista traz dados de cobrança); a máquina "Cobrança recusada (EVO)", quando existe, é o cartão ao lado que alimenta esta lista.
  const charges = filter === "email" || filter === "arquivadas" || !hasPerm(perms, "campanhas") ? null : await loadChargeList(client);
  const chargesCard = !charges ? null : card({
    key: "cobrancas", href: `${base}/cobrancas`, active: charges.available && charges.entries.length > 0, name: "Cobranças",
    status: !charges.available ? "indisponível" : charges.entries.length ? `${charges.entries.length} na lista` : "lista vazia",
    desc: "Os avisos de cobrança do sistema do seu negócio viram uma lista para você revisar. O envio sai com a sua aprovação.",
    stats: <span className="text-[11px] text-muted">{charges.available && charges.entries.length ? `${charges.ready} receberiam · ${charges.out} fora da lista` : "nenhuma mensagem é enviada sem a sua aprovação"}</span>,
  });

  // Camadas sem nenhum cartão (ex.: "Antes do atendimento" sem a Agenda) não aparecem.
  const shownLayers = layers.filter((l) => layerHasCards(l.key, {
    visibleKinds: BOARD_ORDER.filter(visibleKind),
    customLayers: liveCustoms.map((c) => (LEGACY_LAYERS.has(c.layer) ? "depois" : c.layer)),
    special: [...(pedidoEmailCard ? ["primeiro" as const] : []), ...(chargesCard ? ["depois" as const] : [])],
  }));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={client.name} title="Máquinas" subtitle="Rotinas que a Naya executa sozinha: quando algo acontece ou para um público que você escolhe."
        actions={<Link href={`/c/${slug}/campanhas/email-marketing`} className={ghostButtonClass}>Templates e remetente</Link>} />
      <Notice message={typeof aviso === "string" ? aviso : undefined} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Ligadas", `${on}`, `de ${total} máquinas`],
          ["Enviadas (30 dias)", `${all.sent}`, "mensagens"],
          ["Puladas (30 dias)", `${all.skipped}`, "regras como descadastro e limite de frequência"],
          ["Com falha (30 dias)", `${all.failed}`, [all.failed ? "veja o motivo em cada máquina" : "nenhuma", all.outsideWindow ? `${all.outsideWindow} fora da janela de 24h (não é falha)` : "", all.uncertain ? `${all.uncertain} com envio incerto: confira na conversa` : ""].filter(Boolean).join(" · ")],
        ].map(([label, value, note]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-4">
            <span className="text-sm text-muted">{label}</span>
            <div className="font-display text-2xl font-bold tabular-nums">{value}</div>
            <span className="text-xs text-muted">{note}</span>
          </div>
        ))}
      </section>

      {filter === "arquivadas" ? (
        <>
          <p className="text-sm">Máquinas arquivadas. <Link href={base} className="text-accent hover:underline">Voltar às máquinas</Link></p>
          {archivedCount === 0 ? <Card><p className="text-sm text-muted">Nenhuma máquina arquivada.</p></Card> : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {archived.customs.map(customCard)}
              {archived.emails.map(emailCard)}
            </div>
          )}
        </>
      ) : (
        <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 ${COLS[shownLayers.length] ?? "xl:grid-cols-3"}`}>
          {shownLayers.map((layer) => {
            const isEmail = layer.key === "email_marketing";
            return (
              <section key={layer.key} className="flex flex-col gap-2 rounded-2xl bg-ground/70 p-3">
                <header className="flex min-h-[4.25rem] flex-col gap-0.5 px-1">
                  <h2 className="font-display text-lg font-semibold">{layer.title}</h2>
                  <p className="text-xs text-muted">{layer.text}</p>
                </header>
                {layer.key === "primeiro" && pedidoEmailCard}
                {layer.key === "depois" && chargesCard}
                {BOARD_ORDER.filter((k) => AUTOMATION_INFO[k].layer === layer.key).map((kind) => {
                  const info = AUTOMATION_INFO[kind];
                  const a = byKind.get(kind);
                  if (!visibleKind(kind)) return null;
                  if (!a) return (
                    <div key={kind} className="rounded-xl border border-dashed border-line px-3 py-2.5 text-sm">
                      <div className="font-medium">{info.name}</div>
                      <div className="text-xs text-muted">Ainda não criada para esta empresa.</div>
                    </div>
                  );
                  return card({
                    key: kind, id: a.id, toggle: "system", href: `${base}/${a.id}`, edit: EDITABLE_SYSTEM.has(kind) ? `${base}/${a.id}#mensagem` : undefined, active: a.active, name: info.name,
                    desc: kind === "ativos_sem_passagem" ? `Aluno ativo sem passar na catraca há ${ausenciaDays(a.steps)} dias · uma mensagem por ausência` : `${info.trigger} · ${info.timing}${kind === "nps" ? ` · envia ${a.survey_id ? "pesquisa escolhida" : "NPS Padrão"}` : ""}`,
                    stats: kind === "cobranca_evo" ? <span className="text-[11px] text-muted">monta a lista de Cobranças; o envio sai com a sua aprovação</span> : statsLine(a.id),
                });
                })}
                {liveCustoms.filter((c) => (LEGACY_LAYERS.has(c.layer) ? "depois" : c.layer) === layer.key).map(customCard)}
                {isEmail && liveEmails.map(emailCard)}
              </section>
            );
          })}
        </div>
      )}

      {filter !== "arquivadas" && (
        <Card id="modelos" title="Começar de um modelo" note="um clique abre a máquina já preenchida; você confere, escolhe os canais e salva (ela nasce desligada)">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {machineModels.map((m) => (
              <Link key={m.key} href={`${base}/nova/evento?modelo=${m.key}`} className="flex flex-col gap-1 rounded-xl border border-line p-3 hover:border-accent">
                <span className="font-medium">{m.name}</span>
                <span className="text-xs text-muted">{m.description}</span>
                <span className="text-[11px] text-muted">Por evento · {MACHINE_TRIGGERS[m.trigger].label.toLowerCase()}</span>
              </Link>
            ))}
            {emailModels.map((m) => (
              <Link key={m.key} href={`${base}/email-marketing/nova?modelo=${m.key}`} className="flex flex-col gap-1 rounded-xl border border-line p-3 hover:border-accent">
                <span className="font-medium">{m.name}</span>
                <span className="text-xs text-muted">{m.text}</span>
                <span className="text-[11px] text-muted">Para um público · e-mail</span>
              </Link>
            ))}
          </div>
        </Card>
      )}

      {filter !== "arquivadas" && (
        <Card id="criar" title="Criar uma máquina do zero" note="escolha o tipo; quando começa, por onde envia e os passos você define em seguida">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Link href={`${base}/nova/evento`} className="flex flex-col gap-1 rounded-xl border border-line p-4 hover:border-accent">
              <span className="font-medium">Por evento</span>
              <span className="text-sm text-muted">Algo acontece e a sequência de mensagens é disparada.</span>
              <span className="mt-1 text-xs text-muted">{agendaOff ? "Ex.: a conversa foi encerrada; o aniversário do contato." : "Ex.: o cliente compareceu, faltou ou cancelou; a conversa foi encerrada."}</span>
            </Link>
            <Link href={`${base}/email-marketing/nova`} className="flex flex-col gap-1 rounded-xl border border-line p-4 hover:border-accent">
              <span className="font-medium">Para um público</span>
              <span className="text-sm text-muted">E-mail de tempos em tempos para um público do Radar. Para enviar uma vez só, use Campanhas.</span>
              <span className="mt-1 text-xs text-muted">{agendaOff ? "Ex.: clientes novos, quem tem uma etiqueta." : "Ex.: quem não vem há 60 dias, clientes novos."}</span>
            </Link>
          </div>
        </Card>
      )}
      {filter !== "arquivadas" && archivedCount > 0 && (
        <p className="text-sm"><Link href={`${base}?filtro=arquivadas`} className="text-accent hover:underline">Ver máquinas arquivadas ({archivedCount})</Link></p>
      )}
    </div>
  );
}
