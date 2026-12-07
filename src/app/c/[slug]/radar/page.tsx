import Link from "next/link";
import { redirect } from "next/navigation";
import { NpsBadge } from "@/components/nps-badge";
import { PipelineBoard } from "@/components/pipeline-board";
import { NpsReply } from "@/components/nps-reply";
import { loadReplyOptions } from "@/lib/nps-reply-data";
import { suggestedReply } from "@/lib/nps";
import { TemplatePicker } from "@/components/template-editor";
import { exampleVars, templateNeedsAgenda, variablesFor } from "@/lib/templates";
import { BrainIcon, buttonClass, Card, ChannelBadge, CheckIcon, Field, ghostButtonClass, inputClass, Notice, PageHeader, NoAccess } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { isModuleOff, permBlockedByModule } from "@/lib/module-access-data";
import { formatDay, formatInt } from "@/lib/format";
import {
  applyConditions, type Conditions, conditionsNeedAgenda, countList, type CrmRow, describeConditions, listRows, pipelineFor, smartListsFor,
  PIPELINE_FIRST,
} from "@/lib/radar";
const CHANNELS = Object.fromEntries(["whatsapp", "instagram"].map((k) => [k, { label: CHANNEL_LABEL[k] }]));
import { SEND_STATUS } from "@/lib/fila-envios";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { deleteFilter, queueTasks, saveFilter, updateTask } from "../actions";
import { createCampaignFromList } from "../campanhas/criador/actions";

const TEMP = {
  quente: "bg-bad-soft text-bad",
  morno: "bg-warn-soft text-warn",
  frio: "bg-accent-soft text-accent-ink",
};

export default async function RadarPage({ params, searchParams }: PageProps<"/c/[slug]/radar">) {
  const { slug } = await params;
  const sp = await searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const tab = get("aba") ?? "listas";
  if (tab === "modelos") redirect(`/c/${slug}/campanhas/modelos`); // R4: os modelos foram para Marketing Digital
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "radar")) return <NoAccess area="Radar" moduleOff={await permBlockedByModule(client.id, "radar", "tela")} />;
  const supabase = await createClient();
  const manager = hasPerm(perms, "radar");
  const [filters, templates] = await Promise.all([
    supabase.from("crm_filters").select("id, name, conditions, message_template").eq("client_id", client.id).order("created_at"),
    supabase.from("message_templates").select("id, name, purpose, category, status, body, image_url, updated_by, updated_at").eq("client_id", client.id).eq("active", true).order("name"),
  ]);
  // M7: sem a Agenda, as variáveis de atendimento ({hora}, {servico}...) somem e o modelo que depende delas não é oferecido para enviar.
  const agendaOff = await isModuleOff(client.id, "agenda", "ui:radar");
  // Condições do EVO (H1): só aparecem nas empresas com o conector. A tabela do conector é de quem tem Configurações, então a pergunta "tem conector?" é feita pelo servidor, depois de conferida a permissão do Radar.
  const hasEvo = ((await createAdminClient().from("evo_connectors").select("id", { count: "exact", head: true }).eq("client_id", client.id)).count ?? 0) > 0;
  const vars = variablesFor(agendaOff).map(({ key, label }) => ({ key, label }));
  const sendable = (templates.data ?? []).filter((t) => !(agendaOff && templateNeedsAgenda(t)));
  const example = { ...exampleVars, empresa: client.name };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={`${client.name} · Relacionamento`} title="Radar" subtitle="Quem precisa de atenção, o funil, as mensagens e a sua base de contatos num lugar só." />
      <Notice message={sp.aviso} />

      {tab === "listas" && (
        <Lists
          slug={slug} clientId={client.id} manager={manager} canCampaign={hasPerm(perms, "campanhas")} filters={filters.data ?? []} listKey={get("lista")} filterId={get("filtro")}
          templates={sendable} vars={vars} example={example}
          replyTo={get("responder")} company={client.name} campaignId={/^[0-9a-f-]{36}$/.test(get("campanha") ?? "") ? get("campanha") : undefined}
          evo={{ on: hasEvo, debt: hasPerm(perms, "campanhas") }}
        />
      )}
      {tab === "funil" && <Pipeline slug={slug} clientId={client.id} perms={perms} />}
      {tab === "fila" && <Queue slug={slug} clientId={client.id} canSends={hasPerm(perms, "campanhas")} />}
    </div>
  );
}

async function Lists({
  slug, clientId, manager, canCampaign, filters, listKey, filterId, templates, vars, example, replyTo, company, campaignId, evo,
}: {
  slug: string; clientId: string; manager: boolean; canCampaign: boolean;
  filters: { id: string; name: string; conditions: Conditions; message_template: string | null }[];
  listKey?: string; filterId?: string;
  templates: { id: string; name: string; body: string; image_url: string | null }[];
  vars: { key: string; label: string }[];
  example: Record<string, string>;
  replyTo?: string; company: string; campaignId?: string; evo: { on: boolean; debt: boolean };
}) {
  const q = (apply: (x: unknown) => unknown) => apply;
  const agendaOff = await isModuleOff(clientId, "agenda", "ui:radar");
  const SMART_LISTS = smartListsFor(agendaOff);
  const counts = await Promise.all([
    ...SMART_LISTS.map((l) => countList(clientId, q(l.apply))),
    ...filters.map((f) => countList(clientId, q((x) => applyConditions(x, f.conditions)))),
  ]);
  const custom = filters.find((f) => f.id === filterId);
  const smart = custom ? undefined : SMART_LISTS.find((l) => l.key === (listKey ?? SMART_LISTS.find((_, i) => counts[i] > 0)?.key));

  const selected = custom
    ? { title: custom.name, why: describeConditions(custom.conditions), template: custom.message_template ?? "", apply: (q: unknown) => applyConditions(q, custom.conditions), reason: undefined, order: undefined, key: `filtro:${custom.id}` }
    : smart;
  const rows = selected ? await listRows(clientId, q(selected.apply), selected.order) : [];
  const base = `/c/${slug}/radar`;
  const quickParams: Record<string, string> = {};
  const withQuick = (extra: Record<string, string>) => `${base}?${new URLSearchParams(extra)}`;
  const back = custom ? `radar?filtro=${custom.id}` : `radar?lista=${smart?.key ?? ""}`;
  const replying = replyTo ? await replyTarget(clientId, replyTo) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2.5">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-accent-ink"><BrainIcon /> Listas prontas <span className="font-normal text-muted">(regras fixas, sem IA)</span></span>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {SMART_LISTS.map((l, i) => (
            <ListCard key={l.key} href={withQuick({ lista: l.key })} title={l.title} why={l.why} count={counts[i]} active={smart?.key === l.key} />
          ))}
          {filters.map((f, i) => (
            <ListCard key={f.id} href={withQuick({ filtro: f.id })} title={f.name} why="Filtro criado pelo negócio" count={counts[SMART_LISTS.length + i]} active={custom?.id === f.id} custom
              note={agendaOff && conditionsNeedAgenda(f.conditions) ? "Usa condições da Agenda, que está desligada" : undefined} />
          ))}
        </div>
      </div>

      {replying && (
        <div id="responder" className="scroll-mt-24">
        <Card title={`Responder a avaliação de ${replying.name ?? "contato"}`} note={replying.comment ? `“${replying.comment}”` : "sem comentário"}>
          <div className="flex items-center gap-2"><NpsBadge score={replying.score} /></div>
          {replying.replied_at ? (
            <p className="flex items-center gap-1.5 text-sm text-ok"><CheckIcon /> Esta avaliação já foi respondida em {formatDay(replying.replied_at)}.</p>
          ) : (
            <NpsReply
              open
              slug={slug}
              surveyId={replying.response_id}
              back={back}
              suggestion={suggestedReply({ score: replying.score, name: replying.name, company, attendant: replying.me })}
              options={replying.options}
              email={replying.email}
              company={company}
            />
          )}
        </Card>
        </div>
      )}

      {selected && (
        <Card title={selected.title} note={selected.why}>
          <form action={queueTasks} className="flex flex-col gap-4">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="reason" value={selected.title} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th className="w-8 py-2"><span className="sr-only">Selecionar</span></th>
                    <th className="py-2 font-medium">Contato</th>
                    <th className="py-2 font-medium">Por quê</th>
                    <th className="py-2 font-medium">Temperatura</th>
                    <th className="py-2 font-medium">NPS</th>
                    <th className="py-2 font-medium">Responsável</th>
                    {!agendaOff && <th className="py-2 font-medium text-right">Visitas</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-line">
                      <td className="py-2.5">
                        <input type="checkbox" name="contact_ids" value={r.id} defaultChecked={!r.opt_out} disabled={r.opt_out} aria-label={`Selecionar ${r.name ?? "contato"}`} className="size-4" />
                      </td>
                      <td className="py-2.5 pr-2">
                        <Link href={`/c/${slug}/contatos/${r.id}`} className="font-medium hover:underline">{r.name ?? "Sem nome"}</Link>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1">
                          {r.channel && <ChannelBadge kind={r.channel} />}
                          {r.tags.slice(0, 3).map((t) => <span key={t} className="rounded-full bg-ground px-2 py-0.5 text-xs text-muted">{t}</span>)}
                          {r.opt_out && <span className="text-xs text-bad">não quer mensagens</span>}
                        </div>
                      </td>
                      <td className="py-2.5 pr-2">{smart ? smart.reason(r) : reasonForFilter(r)}</td>
                      <td className="py-2.5 pr-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TEMP[r.temperature]}`}>{r.temperature}</span></td>
                      <td className="py-2.5 pr-2">
                        {r.nps_score !== null ? (
                          <div className="flex flex-col items-start gap-0.5">
                            <NpsBadge score={r.nps_score} />
                            {r.nps_replied_at ? (
                              <span className="flex items-center gap-1 text-xs text-ok"><CheckIcon size={11} /> respondido</span>
                            ) : (
                              <Link href={`${base}?${new URLSearchParams({ ...(custom ? { filtro: custom.id } : { lista: smart?.key ?? "" }), ...quickParams, responder: r.id })}#responder`} className="text-xs font-medium text-accent hover:underline">Responder</Link>
                            )}
                          </div>
                        ) : <span className="text-xs text-muted">—</span>}
                      </td>
                      <td className="py-2.5 pr-2 text-muted">{r.assigned_to ?? "Naya (IA)"}</td>
                      {!agendaOff && <td className="py-2.5 text-right tabular-nums">{r.visits > 0 ? formatInt(r.visits) : "—"}</td>}
                    </tr>
                  ))}
                  {rows.length === 0 && <tr><td colSpan={agendaOff ? 6 : 7} className="py-4 text-muted">Ninguém nesta lista agora.</td></tr>}
                </tbody>
              </table>
            </div>
            {rows.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-3 items-end border-t border-line pt-4">
                <TemplatePicker key={selected.key} clientId={clientId} templates={templates} variables={vars} example={example} defaultValue={selected.template} />
                <div className="flex flex-wrap gap-2">
                  {canCampaign && (
                    <>
                      <input type="hidden" name="type" value={custom ? "filtro" : "lista"} />
                      <input type="hidden" name={custom ? "filter_id" : "list"} value={custom ? custom.id : smart?.key ?? ""} />
                      <button formAction={createCampaignFromList} className={buttonClass}>Criar campanha com esta lista</button>
                    </>
                  )}
                  <button className={canCampaign ? ghostButtonClass : buttonClass}>Lembrete para a equipe</button>
                </div>
              </div>
            )}
          </form>
          {custom && manager && (
            <form action={deleteFilter}>
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="id" value={custom.id} />
              <button className="rounded-md px-2 py-1.5 text-xs text-muted hover:bg-bad-soft hover:text-bad">Excluir este filtro</button>
            </form>
          )}
        </Card>
      )}

      {manager && <FilterBuilder slug={slug} clientId={clientId} campaignId={campaignId} evo={evo} />}
    </div>
  );
}

function reasonForFilter(r: CrmRow) {
  if (r.days_since_attendance != null) return `Última visita há ${r.days_since_attendance} dias`;
  if (r.days_since_activity != null) return `Último contato há ${r.days_since_activity} dias`;
  return "—";
}

// Mesmo layout dos grupos de "Sugestões do Cérebro da IA" nos relatórios: selo redondo + título, item com barra à esquerda.
function ListCard({ href, title, why, count, active, custom = false, note }: { href: string; title: string; why: string; count: number; active: boolean; custom?: boolean; note?: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={`flex flex-col gap-2.5 overflow-hidden rounded-xl border p-4 ${active ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-accent/50 hover:bg-accent-soft/30"}`}
    >
      <span className="flex items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-white"><BrainIcon size={14} /></span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold leading-tight">{title}</span>
        <span className="shrink-0 font-display text-lg font-bold tabular-nums">{formatInt(count)}</span>
      </span>
      <span className="border-l-2 border-accent pl-3 text-xs leading-snug text-muted">{custom ? "Filtro personalizado" : why}</span>
      {note && <span className="text-xs text-warn">{note}</span>}
    </Link>
  );
}

async function FilterBuilder({ slug, clientId, campaignId, evo }: { slug: string; clientId: string; campaignId?: string; evo: { on: boolean; debt: boolean } }) {
  const agendaOff = await isModuleOff(clientId, "agenda", "ui:radar");
  const check = (name: string, value: string, label: string) => (
    <label key={value} className="flex items-center gap-1.5 text-sm">
      <input type="checkbox" name={name} value={value} /> {label}
    </label>
  );
  return (
    <details id="novo-filtro" open={!!campaignId} className="scroll-mt-24 rounded-xl border border-line bg-surface p-5">
      <summary className="cursor-pointer font-display text-lg font-semibold">Criar um filtro próprio</summary>
      {campaignId && <p className="mt-2 text-sm text-muted">Você está montando o público de uma campanha. Ao criar o filtro, ele já fica escolhido nela e você volta para o passo 3.</p>}
      <form action={saveFilter} className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        <input type="hidden" name="slug" value={slug} />
        {campaignId && <input type="hidden" name="campanha" value={campaignId} />}
        <Field label="Nome do filtro" className="md:col-span-2"><input name="name" required placeholder="Ex.: Clientes VIP sem vir há 60 dias" className={inputClass} /></Field>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs text-muted">Etapa</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{pipelineFor(agendaOff).map(([k, v]) => check("pipeline_stage_in", k, v.label))}</div>
        </fieldset>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs text-muted">Temperatura</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{["quente", "morno", "frio"].map((t) => check("temperature_in", t, t))}</div>
        </fieldset>
        <fieldset className="flex flex-col gap-1.5 md:col-span-2">
          <legend className="mb-1 text-xs text-muted">Canal</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{Object.entries(CHANNELS).map(([k, v]) => check("channel_in", k, v.label))}</div>
        </fieldset>
        <Field label="Etiquetas (separadas por vírgula)"><input name="tags_any" placeholder="vip, indicação" className={inputClass} /></Field>
        <Field label="Responsável"><input name="assigned_to" placeholder="Ex.: Juliana (recepção)" className={inputClass} /></Field>
        <Field label="Sem contato há pelo menos (dias)"><input name="days_since_activity_gte" inputMode="numeric" className={inputClass} /></Field>
        <Field label="Teve contato nos últimos (dias)"><input name="days_since_activity_lte" inputMode="numeric" className={inputClass} /></Field>
        {!agendaOff && <Field label="Sem vir há pelo menos (dias)"><input name="days_since_attendance_gte" inputMode="numeric" className={inputClass} /></Field>}
        {!agendaOff && <Field label="Veio pelo menos (vezes)"><input name="visits_gte" inputMode="numeric" className={inputClass} /></Field>}
        <Field label="Aniversário nos próximos (dias)"><input name="days_to_birthday_lte" inputMode="numeric" className={inputClass} /></Field>
        <Field label="Cadastrados nos últimos (dias)"><input name="created_within_days" inputMode="numeric" className={inputClass} /></Field>
        <Field label="Cadastrados há mais de (dias)"><input name="created_before_days" inputMode="numeric" className={inputClass} /></Field>
        {evo.on && (
          <fieldset className="grid grid-cols-1 gap-4 rounded-lg border border-line p-3 md:col-span-2 md:grid-cols-2" data-evo-condicoes>
            <legend className="px-1 text-xs text-muted">Alunos do EVO</legend>
            <Field label="Situação no EVO">
              <select name="evo_active" defaultValue="" className={inputClass}>
                <option value="">Qualquer</option>
                <option value="ativo">Ativo</option>
                <option value="inativo">Inativo</option>
              </select>
            </Field>
            <Field label="Contrato vence em até (dias)"><input name="evo_contract_days_lte" inputMode="numeric" className={inputClass} /></Field>
            <Field label="Sem passagem na catraca há (dias ou mais)"><input name="evo_days_since_access_gte" inputMode="numeric" className={inputClass} /></Field>
            {evo.debt && <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" name="evo_debt" /> Devendo no EVO <span className="text-xs text-muted">(só para quem cuida das campanhas; a cobrança sai pela tela de Cobranças)</span></label>}
          </fieldset>
        )}
        <Field label="Mensagem padrão (opcional)" className="md:col-span-2">
          <textarea name="message_template" rows={2} placeholder="Oi {primeiro_nome}! ..." className={inputClass} />
        </Field>
        <button className={`${buttonClass} justify-self-start`}>Criar filtro</button>
      </form>
    </details>
  );
}

async function Pipeline({ slug, clientId, perms }: { slug: string; clientId: string; perms: string[] }) {
  const stages = pipelineFor(await isModuleOff(clientId, "agenda", "ui:radar")).sort((a, b) => a[1].order - b[1].order);
  const columns = await Promise.all(
    stages.map(async ([key, v]) => ({
      key,
      label: v.label,
      count: await countList(clientId, (q) => q.eq("pipeline_stage", key)),
      rows: (await listRows(clientId, (q) => q.eq("pipeline_stage", key), ["last_activity", false], PIPELINE_FIRST))
        .map((r) => ({ id: r.id, name: r.name, channel: r.channel, temperature: r.temperature, nps_score: r.nps_score, last_activity: r.last_activity, visits: r.visits })),
    })),
  );
  return <PipelineBoard slug={slug} columns={columns} canEdit={hasPerm(perms, "clientes")} />;
}

async function Queue({ slug, clientId, canSends }: { slug: string; clientId: string; canSends: boolean }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_tasks")
    .select("id, kind, reason, message, status, created_by_name, created_at, done_by_name, last_error, contacts:contacts!crm_tasks_contact_id_fkey(name)")
    .eq("client_id", clientId)
    .eq("kind", "contato_equipe")
    .order("created_at", { ascending: false })
    .limit(100);
  return (
    <Card title="Lembretes da equipe" note="ligar ou chamar um cliente: a equipe faz e marca como feito">
      {canSends && <p className="mb-3 text-sm text-muted">As mensagens que a Naya envia (campanhas e outras) ficam na <Link href={`/c/${slug}/campanhas/fila`} className="text-accent hover:underline">Fila de envios</Link>, em Marketing Digital.</p>}
      <ul className="flex flex-col divide-y divide-line">
        {(data ?? []).map((t) => {
          const contact = t.contacts as unknown as { name: string | null } | null;
          return (
            <li key={t.id} className="flex flex-col gap-1.5 py-3 md:flex-row md:items-start md:justify-between">
              <div className="flex flex-col gap-1">
                <span className="text-sm">
                  <strong>{contact?.name ?? "Contato"}</strong> · <span className="text-muted">{t.reason}</span>
                </span>
                {t.message && <p className="text-sm text-muted">“{t.message}”</p>}
                <span className="text-xs text-muted">
                  Criado por {t.created_by_name ?? "—"} em {formatDay(t.created_at)}
                  {t.done_by_name && ` · concluído por ${t.done_by_name}`}
                </span>
                {t.status === "falhou" && t.last_error && <span className="text-xs text-bad">Motivo: {t.last_error}</span>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className={`rounded-full px-2.5 py-0.5 text-xs ${t.status === "falhou" ? "bg-bad-soft text-bad" : "bg-ground"}`}>{SEND_STATUS[t.status] ?? t.status}</span>
                {t.status === "fila" && (
                  <>
                    <TaskButton slug={slug} id={t.id} status="feita" label="Marcar como feita" />
                    <TaskButton slug={slug} id={t.id} status="cancelada" label="Cancelar" />
                  </>
                )}
              </div>
            </li>
          );
        })}
        {(data ?? []).length === 0 && <li className="py-4 text-sm text-muted">Nenhum lembrete. Numa lista do Radar, marque os contatos e use “Lembrete para a equipe”.</li>}
      </ul>
    </Card>
  );
}

function TaskButton({ slug, id, status, label }: { slug: string; id: string; status: string; label: string }) {
  return (
    <form action={updateTask}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="back" value="radar?aba=fila" />
      <button className="rounded-md border border-line px-2 py-1 text-xs hover:bg-ground">{label}</button>
    </form>
  );
}

// Cliente escolhido para responder a última avaliação de NPS.
async function replyTarget(clientId: string, contactId: string) {
  const supabase = await createClient();
  const [{ data }, { data: me }] = await Promise.all([
    supabase
      .from("contact_crm")
      .select("id, name, phone, email, opt_out, nps_score, nps_comment, nps_response_id, nps_replied_at")
      .eq("client_id", clientId)
      .eq("id", contactId)
      .maybeSingle(),
    supabase.rpc("my_name", { target: clientId }),
  ]);
  if (!data?.nps_response_id || data.nps_score === null) return null;
  const { data: resp } = await supabase.from("nps_responses").select("conversation_id").eq("id", data.nps_response_id).eq("client_id", clientId).maybeSingle();
  return {
    name: data.name as string | null, email: data.email as string | null, opt_out: data.opt_out as boolean,
    score: data.nps_score as number, comment: data.nps_comment as string | null, response_id: data.nps_response_id as string,
    replied_at: data.nps_replied_at as string | null, me: (me as string | null) ?? null,
    options: (await loadReplyOptions(clientId, [{ key: "r", conversationId: resp?.conversation_id ?? null, phone: data.phone as string | null, optOut: data.opt_out as boolean }])).get("r")!,
  };
}
