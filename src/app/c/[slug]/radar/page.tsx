import Link from "next/link";
import { NpsBadge } from "@/components/nps-badge";
import { NpsReply } from "@/components/nps-reply";
import { suggestedReply, whatsappNumber } from "@/lib/nps";
import { ImageField } from "@/components/image-field";
import { TemplateEditor, TemplatePicker } from "@/components/template-editor";
import { exampleVars, VARIABLES } from "@/lib/templates";
import { buttonClass, Card, ChannelBadge, Field, ghostButtonClass, inputClass, Notice, PageHeader, NoAccess } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatInt } from "@/lib/format";
import {
  applyConditions, type Conditions, countList, type CrmRow, describeConditions, listRows, PIPELINE, SMART_LISTS,
} from "@/lib/radar";
const CHANNELS = Object.fromEntries(["whatsapp", "instagram", "site", "telegram"].map((k) => [k, { label: CHANNEL_LABEL[k] }]));
import { createClient } from "@/lib/supabase/server";
import { deleteFilter, deleteTemplate, queueTasks, saveFilter, saveTemplate, updateTask } from "../actions";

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
  const client = await getClientBySlug(slug);
  const perms = await myPerms(client.id);
  if (!hasPerm(perms, "radar")) return <NoAccess area="Radar" />;
  const supabase = await createClient();
  const manager = hasPerm(perms, "radar");
  const [filters, templates] = await Promise.all([
    supabase.from("crm_filters").select("id, name, conditions, message_template").eq("client_id", client.id).order("created_at"),
    supabase.from("message_templates").select("id, name, purpose, category, status, body, image_url, updated_by, updated_at").eq("client_id", client.id).eq("active", true).order("name"),
  ]);
  const vars = VARIABLES.map(({ key, label }) => ({ key, label }));
  const example = { ...exampleVars, empresa: client.name };
  const base = `/c/${slug}/radar`;

  const tabs = [
    { key: "listas", label: "Com quem falar" },
    { key: "funil", label: "Pipeline" },
    { key: "fila", label: "Fila de mensagens" },
    { key: "modelos", label: "Modelos de mensagem" },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow={`${client.name} · CRM`} title="Radar" />
      <Notice message={sp.aviso} />
      <nav aria-label="Seções do Radar" className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`${base}?aba=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={`whitespace-nowrap px-3 py-2 text-sm ${tab === t.key ? "border-b-2 border-accent font-semibold" : "text-muted hover:text-ink"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "listas" && (
        <Lists
          slug={slug} clientId={client.id} manager={manager} filters={filters.data ?? []} listKey={get("lista")} filterId={get("filtro")}
          templates={templates.data ?? []} vars={vars} example={example}
          replyTo={get("responder")} company={client.name}
        />
      )}
      {tab === "funil" && <Pipeline slug={slug} clientId={client.id} />}
      {tab === "fila" && <Queue slug={slug} clientId={client.id} />}
      {tab === "modelos" && <Templates slug={slug} clientId={client.id} templates={templates.data ?? []} vars={vars} example={example} />}
    </div>
  );
}

async function Lists({
  slug, clientId, manager, filters, listKey, filterId, templates, vars, example, replyTo, company,
}: {
  slug: string; clientId: string; manager: boolean;
  filters: { id: string; name: string; conditions: Conditions; message_template: string | null }[];
  listKey?: string; filterId?: string;
  templates: { id: string; name: string; body: string; image_url: string | null }[];
  vars: { key: string; label: string }[];
  example: Record<string, string>;
  replyTo?: string; company: string;
}) {
  const q = (apply: (x: unknown) => unknown) => apply;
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
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5">
        {SMART_LISTS.map((l, i) => (
          <ListCard key={l.key} href={withQuick({ lista: l.key })} title={l.title} why={l.why} count={counts[i]} active={smart?.key === l.key} />
        ))}
        {filters.map((f, i) => (
          <ListCard key={f.id} href={withQuick({ filtro: f.id })} title={f.name} why="Filtro criado pelo negócio" count={counts[SMART_LISTS.length + i]} active={custom?.id === f.id} custom />
        ))}
      </div>

      {replying && (
        <div id="responder" className="scroll-mt-24">
        <Card title={`Responder a avaliação de ${replying.name ?? "contato"}`} note={replying.comment ? `“${replying.comment}”` : "sem comentário"}>
          <div className="flex items-center gap-2"><NpsBadge score={replying.score} /></div>
          {replying.replied_at ? (
            <p className="text-sm text-ok">✓ Esta avaliação já foi respondida em {formatDay(replying.replied_at)}.</p>
          ) : (
            <NpsReply
              open
              slug={slug}
              surveyId={replying.response_id}
              back={back}
              suggestion={suggestedReply({ score: replying.score, name: replying.name, company, attendant: replying.me })}
              phone={whatsappNumber(replying.phone)}
              email={replying.email}
              company={company}
              optOut={replying.opt_out}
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
                    <th className="py-2 font-medium text-right">Visitas</th>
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
                              <span className="text-xs text-ok">✓ respondido</span>
                            ) : (
                              <Link href={`${base}?${new URLSearchParams({ ...(custom ? { filtro: custom.id } : { lista: smart?.key ?? "" }), ...quickParams, responder: r.id })}#responder`} className="text-xs font-medium text-accent hover:underline">Responder</Link>
                            )}
                          </div>
                        ) : <span className="text-xs text-muted">—</span>}
                      </td>
                      <td className="py-2.5 pr-2 text-muted">{r.assigned_to ?? "Naya (IA)"}</td>
                      <td className="py-2.5 text-right tabular-nums">{r.visits > 0 ? formatInt(r.visits) : "—"}</td>
                    </tr>
                  ))}
                  {rows.length === 0 && <tr><td colSpan={7} className="py-4 text-muted">Ninguém nesta lista agora.</td></tr>}
                </tbody>
              </table>
            </div>
            {rows.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-3 items-end border-t border-line pt-4">
                <TemplatePicker key={selected.key} clientId={clientId} templates={templates} variables={vars} example={example} defaultValue={selected.template} />
                <div className="flex flex-wrap gap-2">
                  <button name="kind" value="mensagem_ia" className={buttonClass}>Colocar na fila da IA</button>
                  <button name="kind" value="contato_equipe" className={ghostButtonClass}>Lembrete para a equipe</button>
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

      {manager && <FilterBuilder slug={slug} />}
    </div>
  );
}

function reasonForFilter(r: CrmRow) {
  if (r.days_since_attendance != null) return `Última visita há ${r.days_since_attendance} dias`;
  if (r.days_since_activity != null) return `Último contato há ${r.days_since_activity} dias`;
  return "—";
}

function ListCard({ href, title, why, count, active, custom = false }: { href: string; title: string; why: string; count: number; active: boolean; custom?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={`flex flex-col gap-1 rounded-xl border p-3.5 ${active ? "border-accent bg-accent-soft" : "border-line bg-surface hover:bg-ground"}`}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold leading-tight">{title}</span>
        <span className="font-display text-xl font-bold tabular-nums">{formatInt(count)}</span>
      </span>
      <span className="text-xs text-muted">{custom ? "Filtro personalizado" : why}</span>
    </Link>
  );
}

function FilterBuilder({ slug }: { slug: string }) {
  const check = (name: string, value: string, label: string) => (
    <label key={value} className="flex items-center gap-1.5 text-sm">
      <input type="checkbox" name={name} value={value} /> {label}
    </label>
  );
  return (
    <details className="rounded-xl border border-line bg-surface p-5">
      <summary className="cursor-pointer font-display text-lg font-semibold">Criar um filtro próprio</summary>
      <form action={saveFilter} className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        <input type="hidden" name="slug" value={slug} />
        <Field label="Nome do filtro" className="md:col-span-2"><input name="name" required placeholder="Ex.: Clientes VIP sem vir há 60 dias" className={inputClass} /></Field>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-xs text-muted">Etapa</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{Object.entries(PIPELINE).map(([k, v]) => check("pipeline_stage_in", k, v.label))}</div>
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
        <Field label="Sem vir há pelo menos (dias)"><input name="days_since_attendance_gte" inputMode="numeric" className={inputClass} /></Field>
        <Field label="Veio pelo menos (vezes)"><input name="visits_gte" inputMode="numeric" className={inputClass} /></Field>
        <Field label="Aniversário nos próximos (dias)"><input name="days_to_birthday_lte" inputMode="numeric" className={inputClass} /></Field>
        <Field label="Mensagem padrão (opcional)" className="md:col-span-2">
          <textarea name="message_template" rows={2} placeholder="Oi {primeiro_nome}! ..." className={inputClass} />
        </Field>
        <button className={`${buttonClass} justify-self-start`}>Criar filtro</button>
      </form>
    </details>
  );
}

async function Pipeline({ slug, clientId }: { slug: string; clientId: string }) {
  const stages = Object.entries(PIPELINE).sort((a, b) => a[1].order - b[1].order);
  const columns = await Promise.all(
    stages.map(async ([key]) => ({
      key,
      count: await countList(clientId, (q) => q.eq("pipeline_stage", key)),
      rows: await listRows(clientId, (q) => q.eq("pipeline_stage", key), ["last_activity", false], 8),
    })),
  );
  return (
    <div className="grid grid-flow-col auto-cols-[minmax(240px,1fr)] gap-3 overflow-x-auto pb-2">
      {columns.map((c) => (
        <section key={c.key} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3">
          <h2 className="flex justify-between text-sm font-semibold">
            {PIPELINE[c.key].label} <span className="font-normal text-muted">{formatInt(c.count)}</span>
          </h2>
          {c.rows.map((r) => (
            <Link key={r.id} href={`/c/${slug}/contatos/${r.id}`} className="flex flex-col gap-1 rounded-lg border border-line bg-ground p-2.5 hover:border-accent">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{r.name ?? "Sem nome"}</span>
                <span className="flex gap-1">
                  <NpsBadge score={r.nps_score} compact />
                  <span className={`rounded-full px-1.5 text-[11px] ${TEMP[r.temperature]}`}>{r.temperature}</span>
                </span>
              </span>
              <span className="text-xs text-muted">
                {CHANNEL_LABEL[r.channel] ?? "—"} · {r.last_activity ? formatDay(r.last_activity) : "—"}
                {r.visits > 0 && ` · ${formatInt(r.visits)} visita(s)`}
              </span>
            </Link>
          ))}
          {c.count > c.rows.length && <span className="text-xs text-muted">e mais {formatInt(c.count - c.rows.length)}</span>}
        </section>
      ))}
    </div>
  );
}

async function Queue({ slug, clientId }: { slug: string; clientId: string }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_tasks")
    .select("id, kind, reason, message, media_url, status, created_by_name, created_at, done_by_name, contacts:contacts!crm_tasks_contact_id_fkey(name)")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(100);
  const STATUS: Record<string, string> = {
    fila: "Na fila", enviada: "Enviada pela IA", feita: "Feita", cancelada: "Cancelada",
  };
  return (
    <Card title="Fila de mensagens e lembretes" note="a Naya envia as mensagens pelo canal de cada cliente quando os canais estiverem conectados">
      <ul className="flex flex-col divide-y divide-line">
        {(data ?? []).map((t) => {
          const contact = t.contacts as unknown as { name: string | null } | null;
          return (
            <li key={t.id} className="flex flex-col gap-1.5 py-3 md:flex-row md:items-start md:justify-between">
              <div className="flex flex-col gap-1">
                <span className="text-sm">
                  <strong>{contact?.name ?? "Contato"}</strong> · {t.kind === "mensagem_ia" ? "Mensagem da IA" : "Lembrete para a equipe"} · <span className="text-muted">{t.reason}</span>
                </span>
                {t.message && <p className="text-sm text-muted">“{t.message}”</p>}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {t.media_url && <img src={t.media_url} alt="Imagem que vai junto" className="size-16 rounded-lg border border-line object-cover" />}
                <span className="text-xs text-muted">
                  Criado por {t.created_by_name ?? "—"} em {formatDay(t.created_at)}
                  {t.done_by_name && ` · concluído por ${t.done_by_name}`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="rounded-full bg-ground px-2.5 py-0.5 text-xs">{STATUS[t.status]}</span>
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
        {(data ?? []).length === 0 && <li className="py-4 text-sm text-muted">A fila está vazia. Escolha uma lista em “Com quem falar” e coloque contatos na fila.</li>}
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

const CATEGORIES: Record<string, string> = {
  boas_vindas: "Boas-vindas", confirmacao: "Confirmação", lembrete: "Lembrete", aniversario: "Aniversário",
  retorno: "Retorno", reativacao: "Reativação", pos_atendimento: "Pós-atendimento", nps: "Pesquisa de satisfação", geral: "Geral",
};
const META: Record<string, string> = { utilidade: "Utilidade (mais barato)", marketing: "Marketing" };
const STATUS_META: Record<string, string> = { rascunho: "Rascunho", em_analise: "Em análise na Meta", aprovado: "Aprovado pela Meta", recusado: "Recusado pela Meta" };

function Templates({
  slug, clientId, templates, vars, example,
}: {
  slug: string;
  clientId: string;
  templates: { id: string; name: string; purpose: string; category: string; status: string; body: string; image_url: string | null; updated_by: string | null; updated_at: string }[];
  vars: { key: string; label: string }[];
  example: Record<string, string>;
}) {
  const form = (t?: (typeof templates)[number]) => (
    <form action={saveTemplate} className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <input type="hidden" name="slug" value={slug} />
      {t && <input type="hidden" name="id" value={t.id} />}
      <Field label="Nome do modelo"><input name="name" required defaultValue={t?.name} className={inputClass} /></Field>
      <Field label="Para que serve">
        <select name="purpose" defaultValue={t?.purpose ?? "geral"} className={inputClass}>
          {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Tipo na Meta (WhatsApp)">
        <select name="category" defaultValue={t?.category ?? "utilidade"} className={inputClass}>
          {Object.entries(META).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <div className="md:col-span-2"><TemplateEditor name="body" defaultValue={t?.body} variables={vars} example={example} /></div>
      <div className="md:col-span-2"><ImageField clientId={clientId} defaultUrl={t?.image_url} label="Imagem (opcional): vai junto com o texto, como no WhatsApp" /></div>
      <button className={`${buttonClass} justify-self-start`}>Salvar modelo</button>
    </form>
  );
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        A equipe pode ajustar qualquer modelo. As variáveis entre chaves são preenchidas com os dados de cada cliente na hora do envio. No WhatsApp, mensagens enviadas fora da conversa precisam de modelo aprovado pela Meta; os de utilidade (confirmação, lembrete) custam menos que os de marketing.
      </p>
      <details className="rounded-xl border border-line bg-surface p-4">
        <summary className="cursor-pointer font-display text-base font-semibold">Novo modelo</summary>
        <div className="mt-3">{form()}</div>
      </details>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {templates.map((t) => (
          <section key={t.id} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-semibold">{t.name}</h3>
              <span className="flex gap-1"><span className="rounded-full bg-ground px-2 py-0.5 text-xs text-muted">{CATEGORIES[t.purpose] ?? t.purpose}</span><span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent-ink">{STATUS_META[t.status] ?? t.status}</span></span>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {t.image_url && <img src={t.image_url} alt="" className="max-h-40 w-fit rounded-lg border border-line object-cover" />}
            <p className="whitespace-pre-wrap text-sm text-muted">{t.body}</p>
            <span className="text-xs text-muted">{t.updated_by ? `Editado por ${t.updated_by}` : "Modelo padrão"}</span>
            <details>
              <summary className="cursor-pointer text-sm text-accent">Editar</summary>
              <div className="mt-3 flex flex-col gap-2">
                {form(t)}
                <form action={deleteTemplate}>
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="id" value={t.id} />
                  <button className="rounded-md px-2 py-1.5 text-xs text-muted hover:bg-bad-soft hover:text-bad">Excluir modelo</button>
                </form>
              </div>
            </details>
          </section>
        ))}
      </div>
    </div>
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
  return {
    name: data.name as string | null, phone: data.phone as string | null, email: data.email as string | null, opt_out: data.opt_out as boolean,
    score: data.nps_score as number, comment: data.nps_comment as string | null, response_id: data.nps_response_id as string,
    replied_at: data.nps_replied_at as string | null, me: (me as string | null) ?? null,
  };
}
