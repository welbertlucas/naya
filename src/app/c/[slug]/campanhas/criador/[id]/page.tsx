import Link from "next/link";
import { notFound } from "next/navigation";
import { attachBlankArt, cancelCampaign, deleteCampaign, dispatchCampaign, duplicateCampaign, saveArtChoice, saveAudience, saveEmailTemplate, saveMessage } from "../actions";
import { ArtPromptForm } from "@/components/art-prompt-form";
import { AttachIcon, Card, Field, Notice, Pill, SparkleIcon, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { isAudience } from "@/lib/campaign-audience";
import { audienceRows, CAMPAIGN_STATUS, tagsInUse } from "@/lib/campaigns";
import { BULK_DAILY_DEFAULT, qrCampaignNotice } from "@/lib/bulk-send-rules";
import { generateCopies, OBJECTIVES, type Objective, TONES, type Tone } from "@/lib/copies";
import { getClientBySlug } from "@/lib/data";
import { countList, describeConditions, type Conditions, smartListsFor } from "@/lib/radar";
import { isModuleOff } from "@/lib/module-access-data";
import { createClient } from "@/lib/supabase/server";
import { EMAIL_RUN_LABEL } from "@/lib/campaign-email-rules";
import { emailServiceProblem, getSender, previewAudience, senderPolicy, senderProblem } from "@/lib/email-marketing";
import { exampleVars, renderTemplate } from "@/lib/templates";
import { createAdminClient } from "@/lib/supabase/admin";
import { plural } from "@/lib/format";

const TZ = "America/Sao_Paulo";
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: TZ });
const STEPS = ["Legenda e copy", "Arte", "Para quem", "Disparo"];
const EMAIL_STEPS: [number, string][] = [[1, "Template do e-mail"], [3, "Para quem"], [4, "Disparo"]]; // M1: a campanha de e-mail não tem arte (o e-mail vem do template)
const CHANNEL_LABEL: Record<string, string> = { whatsapp: "WhatsApp", whatsapp_gateway: "WhatsApp por QR", instagram: "Instagram", email: "E-mail" };
const pick = <T extends string>(v: unknown, list: Record<string, unknown>, fallback: T) => (typeof v === "string" && v in list ? (v as T) : fallback);
const TASK_LABEL: Record<string, string> = { fila: "Na fila", enviada: "Enviadas", feita: "Feitas", cancelada: "Canceladas" };

// Criador de campanhas: os 4 passos de uma campanha.
export default async function CampaignWizard({ params, searchParams }: PageProps<"/c/[slug]/campanhas/criador/[id]">) {
  const { slug, id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const { data: c } = await supabase.from("campaigns").select("id, name, objective, message, art_id, audience, status, scheduled_for, recipients, queued_at, created_by_name, channel, email_template_id").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!c) notFound();
  const draft = c.status === "rascunho";
  const isEmail = c.channel === "email";
  const ready = isEmail ? !!c.email_template_id : !!c.message;
  const asked = Math.min(4, Math.max(1, Number(sp.passo) || (ready ? (isEmail || c.art_id !== null || c.audience?.type ? 3 : 2) : 1)));
  const step = draft ? (isEmail && asked === 2 ? 3 : asked) : 4;
  const base = `/c/${slug}/campanhas/criador/${id}`;
  const img = (artId: string, v = "") => `/c/${slug}/campanhas/artes/imagem?id=${artId}&f=quadrado${v ? `&v=${v}` : ""}`;
  const hidden = <><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /></>;
  const audience = isAudience(c.audience) ? c.audience : null;

  return (
    <div className="flex flex-col gap-5">
      <Notice message={sp.aviso} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <Link href={`/c/${slug}/campanhas/criador`} className="text-xs text-muted hover:text-accent">← Todas as campanhas</Link>
          <h2 className="font-display text-xl font-semibold">{c.name}</h2>
        </div>
        <Pill tone={CAMPAIGN_STATUS[c.status]?.tone ?? "muted"}>{CAMPAIGN_STATUS[c.status]?.label ?? c.status}</Pill>
      </div>
      <nav aria-label="Passos da campanha">
        <ol className={`grid grid-cols-2 gap-2 ${isEmail ? "sm:grid-cols-3" : "sm:grid-cols-4"}`}>
          {(isEmail ? EMAIL_STEPS : STEPS.map((s, i): [number, string] => [i + 1, s])).map(([n, s]) => {
            const active = n === step;
            const doneStep = (n === 1 && ready) || (n === 2 && (c.art_id !== null || step > 2)) || (n === 3 && !!audience) || (n === 4 && !draft);
            const cls = `flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${active ? "border-accent bg-accent-soft font-semibold text-accent-ink" : "border-line bg-surface"}`;
            const body = <><span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs ${doneStep ? "bg-ok text-white" : active ? "bg-accent text-white" : "bg-ground text-muted"}`}>{doneStep ? "✓" : n}</span>{s}</>;
            return <li key={s}>{draft ? <Link href={`${base}?passo=${n}`} aria-current={active ? "step" : undefined} className={cls}>{body}</Link> : <span className={cls}>{body}</span>}</li>;
          })}
        </ol>
      </nav>
      {step === 1 && (isEmail ? <StepEmailTemplate /> : <StepMessage />)}
      {step === 2 && <StepArt />}
      {step === 3 && <StepAudience />}
      {step === 4 && <StepDispatch />}
    </div>
  );

  // Passo 1 ---------------------------------------------------------------------------------------
  async function StepMessage() {
    const objective = pick<Objective>(sp.objetivo, OBJECTIVES, (c!.objective as Objective) ?? "promocao");
    const tone = pick<Tone>(sp.tom, TONES, "acolhedor");
    const details = typeof sp.detalhes === "string" ? sp.detalhes.slice(0, 300) : "";
    const serviceId = typeof sp.servico === "string" ? sp.servico : "";
    const [{ data: offerings }, { data: settings }, { data: library }] = await Promise.all([
      supabase.from("offerings").select("id, name, price, promo_price, promo_until, duration_min").eq("client_id", client.id).eq("active", true).order("sort").order("name"),
      supabase.from("client_settings").select("assistant_name").eq("client_id", client.id).maybeSingle(),
      supabase.from("content_copies").select("id, title, body").eq("client_id", client.id).eq("channel", "whatsapp").order("created_at", { ascending: false }).limit(10),
    ]);
    const o = (offerings ?? []).find((x) => x.id === serviceId) ?? null;
    const copies = typeof sp.gerar === "string"
      ? generateCopies(
          { objective, channel: "whatsapp", tone, details, service: o ? { name: o.name, price: o.price === null ? null : Number(o.price), promoPrice: o.promo_price === null ? null : Number(o.promo_price), promoUntil: o.promo_until, duration: o.duration_min } : null },
          { company: client.name, assistant: settings?.assistant_name ?? "Naya", address: [client.street, client.street_number].filter(Boolean).join(", ") || null, city: client.city, whatsapp: null },
        )
      : [];
    const use = (text: string, key: string) => (
      <form action={saveMessage} key={key}>
        {hidden}<input type="hidden" name="name" value={c!.name} /><input type="hidden" name="objective" value={objective} /><input type="hidden" name="message" value={text} />
        <button className="rounded-lg border border-line px-3 py-1 text-xs hover:border-accent hover:text-accent">Usar esta e avançar</button>
      </form>
    );
    return (
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[380px_1fr]">
        <Card title="Gerar legendas para a campanha">
          <form className="flex flex-col gap-3">
            <input type="hidden" name="passo" value="1" /><input type="hidden" name="gerar" value="1" />
            <Field label="Objetivo"><select name="objetivo" defaultValue={objective} className={inputClass}>{Object.entries(OBJECTIVES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Serviço (opcional)">
              <select name="servico" defaultValue={serviceId} className={inputClass}>
                <option value="">Nenhum em especial</option>
                {(offerings ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </Field>
            <Field label="Tom"><select name="tom" defaultValue={tone} className={inputClass}>{Object.entries(TONES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Detalhes (opcional): data, condição, frase do cliente…"><textarea name="detalhes" rows={2} defaultValue={details} maxLength={300} className={inputClass} /></Field>
            <button className={`${buttonClass} flex items-center justify-center gap-1.5`}><SparkleIcon /> Gerar 3 versões</button>
            <p className="text-xs text-muted">Sem custo. {"{primeiro_nome}"} vira o nome de cada contato no envio.</p>
          </form>
        </Card>
        <div className="flex flex-col gap-4">
          {copies.length > 0 && (
            <Card title="Escolha uma versão">
              <ul className="flex flex-col gap-3">
                {copies.map((t, i) => <li key={i} className="flex flex-col gap-2 rounded-xl border border-line p-4"><p className="whitespace-pre-wrap text-sm">{t}</p>{use(t, `g${i}`)}</li>)}
              </ul>
            </Card>
          )}
          <Card title="Mensagem da campanha" note="Escreva, cole ou ajuste a versão escolhida">
            <form action={saveMessage} className="flex flex-col gap-3">
              {hidden}<input type="hidden" name="objective" value={c!.objective ?? objective} />
              <Field label="Nome da campanha"><input name="name" defaultValue={c!.name} maxLength={120} className={inputClass} /></Field>
              <Field label="Mensagem"><textarea name="message" rows={6} maxLength={2000} defaultValue={c!.message ?? ""} placeholder="Oi {primeiro_nome}! …" className={inputClass} /></Field>
              <p className="text-xs text-muted">Variáveis: {"{primeiro_nome}"}, {"{nome}"}, {"{empresa}"}, {"{servico}"}, {"{link_indicacao}"}…</p>
              <button className={`${buttonClass} self-start`}>Salvar e avançar</button>
            </form>
          </Card>
          {(library ?? []).length > 0 && (
            <Card title="Da sua biblioteca de legendas (WhatsApp)">
              <ul className="flex flex-col divide-y divide-line">
                {(library ?? []).map((l) => <li key={l.id} className="flex flex-col gap-2 py-3"><span className="text-xs text-muted">{l.title}</span><p className="whitespace-pre-wrap text-sm">{l.body}</p>{use(l.body, l.id)}</li>)}
              </ul>
            </Card>
          )}
        </div>
      </div>
    );
  }

  // Passo 1 da campanha de e-mail ---------------------------------------------------------------
  async function StepEmailTemplate() {
    // O template é do E-mail Marketing (regra do banco: Máquinas); quem cuida só das campanhas o lê pelo serviço, sempre dentro da empresa.
    const { data: templates } = await createAdminClient().from("email_templates").select("id, name, subject, body, button_label").eq("client_id", client.id).eq("active", true).is("archived_at", null).order("is_default", { ascending: false }).order("name");
    return (
      <div className="flex flex-col gap-4">
        <Card title="Template do e-mail" note="o assunto e o texto saem do template; {primeiro_nome} vira o nome de cada contato">
          <form action={saveEmailTemplate} className="flex flex-col gap-3">
            {hidden}
            <Field label="Nome da campanha"><input name="name" defaultValue={c!.name} maxLength={120} className={inputClass} /></Field>
            <ul className="flex flex-col gap-2">
              {(templates ?? []).map((t) => (
                <li key={t.id}>
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3 hover:border-accent has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                    <input type="radio" name="template_id" value={t.id} defaultChecked={t.id === c!.email_template_id} required className="mt-1" />
                    <span className="flex flex-col gap-0.5 text-sm"><b>{t.name}</b><span className="text-xs text-muted">Assunto: {renderTemplate(t.subject, exampleVars)}</span><span className="line-clamp-3 whitespace-pre-wrap text-muted">{renderTemplate(t.body, exampleVars)}</span></span>
                  </label>
                </li>
              ))}
              {(templates ?? []).length === 0 && <li className="text-sm text-muted">Nenhum template ativo.</li>}
            </ul>
            <button className={`${buttonClass} self-start`} disabled={(templates ?? []).length === 0}>Salvar e avançar</button>
          </form>
          <p className="mt-3 text-xs text-muted">Para criar ou editar templates, o remetente e a logo, abra <Link href={`/c/${slug}/campanhas/email-marketing`} className="text-accent hover:underline">E-mail Marketing</Link>.</p>
        </Card>
      </div>
    );
  }

  // Passo 2 ---------------------------------------------------------------------------------------
  async function StepArt() {
    const { data: arts } = await supabase.from("content_arts").select("id, title, updated_at").eq("client_id", client.id).order("created_at", { ascending: false }).limit(24);
    const current = (arts ?? []).find((a) => a.id === c!.art_id);
    return (
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[380px_1fr]">
        <div className="flex flex-col gap-4">
          <Card title="Arte da campanha">
            {c!.art_id ? (
              <div className="flex flex-col gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img(c!.art_id, current ? String(Date.parse(current.updated_at)) : "")} alt={current?.title ?? "Arte"} className="aspect-square w-full rounded-xl bg-ground object-cover" />
                <Link href={`/c/${slug}/campanhas/artes/${c!.art_id}`} className="block rounded-lg bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-ink hover:underline">Ajustar textos, modelo e foto no Criador de artes</Link>
                <Link href={`${base}?passo=3`} className={`${buttonClass} text-center`}>Avançar</Link>
              </div>
            ) : <p className="text-sm text-muted">Nenhuma arte escolhida. A campanha pode sair só com texto.</p>}
            <form action={saveArtChoice} className="mt-3">{hidden}<input type="hidden" name="art_id" value="" /><button className={ghostButtonClass}>Seguir sem arte</button></form>
          </Card>
          <Card title="Criar uma arte agora">
            <form action={saveArtChoice} className="flex flex-col gap-3">
              {hidden}
              <textarea name="prompt" rows={3} maxLength={1500} required placeholder="Ex.: Promoção de limpeza de pele por R$ 129 até sexta" className={inputClass} />
              <button className={`${buttonClass} flex items-center justify-center gap-1.5`}><SparkleIcon /> Criar arte (sem custo)</button>
              <p className="text-xs text-muted">Formato quadrado, nas cores da marca e com o telefone da empresa. Monta o modelo na hora, sem gastar crédito de IA.</p>
            </form>
            <ArtPromptForm slug={slug} />
            <form action={attachBlankArt} className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
              {hidden}
              <span className="text-xs text-muted">Ou, se já tem a imagem pronta:</span>
              <button className={`${ghostButtonClass} flex items-center justify-center gap-1.5`}><AttachIcon /> Anexar imagem</button>
            </form>
          </Card>
        </div>
        <Card title="Ou escolha uma das suas artes" note={`${(arts ?? []).length} ${plural((arts ?? []).length, "arte", "artes")}`}>
          {(arts ?? []).length ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {(arts ?? []).map((a) => (
                <li key={a.id}>
                  <form action={saveArtChoice}>
                    {hidden}<input type="hidden" name="art_id" value={a.id} />
                    <button className={`flex w-full flex-col gap-1.5 rounded-xl border bg-surface p-2 text-left hover:border-accent ${a.id === c!.art_id ? "border-accent ring-2 ring-accent/30" : "border-line"}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img(a.id, String(Date.parse(a.updated_at)))} alt="" loading="lazy" className="aspect-square w-full rounded-lg bg-ground object-cover" />
                      <span className="line-clamp-2 text-xs font-medium">{a.title}</span>
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Nenhuma arte ainda. Crie uma ao lado.</p>}
        </Card>
      </div>
    );
  }

  // Passo 3 ---------------------------------------------------------------------------------------
  async function StepAudience() {
    // M7: sem a Agenda, as listas, a etapa "Agendados" e os campos de comparecimento somem, como no Radar.
    const agendaOff = await isModuleOff(client.id, "agenda", "ui:campanha");
    const SMART_LISTS = smartListsFor(agendaOff);
    const [counts, { data: filters }, tags, preview] = await Promise.all([
      Promise.all(SMART_LISTS.map((l) => countList(client.id, l.apply))),
      supabase.from("crm_filters").select("id, name, conditions").eq("client_id", client.id).order("name"),
      tagsInUse(client.id),
      audienceRows(client.id, audience, 2000),
    ]);
    const chosen = (type: string, extra?: (a: NonNullable<typeof audience>) => boolean) => audience?.type === type && (!extra || extra(audience));
    const opt = (active: boolean) => `flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:border-accent ${active ? "border-accent bg-accent-soft" : "border-line"}`;
    const check = (name: string, value: string, label: string, on: boolean) => (
      <label key={value} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs"><input type="checkbox" name={name} value={value} defaultChecked={on} />{label}</label>
    );
    return (
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-4">
          <Card title="Listas prontas do Radar">
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {SMART_LISTS.map((l, i) => (
                <li key={l.key}>
                  <form action={saveAudience}>{hidden}<input type="hidden" name="type" value="lista" /><input type="hidden" name="list" value={l.key} /><input type="hidden" name="stay" value="1" />
                    <button className={opt(chosen("lista", (a) => a.type === "lista" && a.list === l.key))}><span><b className="font-medium">{l.title}</b><span className="block text-xs text-muted">{l.why}</span></span><span className="text-xs text-muted">{counts[i]}</span></button>
                  </form>
                </li>
              ))}
              <li>
                <form action={saveAudience}>{hidden}<input type="hidden" name="type" value="todos" /><input type="hidden" name="stay" value="1" />
                  <button className={opt(chosen("todos"))}><span><b className="font-medium">Todos os contatos</b><span className="block text-xs text-muted">Menos quem pediu para não receber</span></span></button>
                </form>
              </li>
            </ul>
          </Card>
          {(filters ?? []).length > 0 && (
            <Card title="Filtros salvos no Radar">
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(filters ?? []).map((f) => (
                  <li key={f.id}>
                    <form action={saveAudience}>{hidden}<input type="hidden" name="type" value="filtro" /><input type="hidden" name="filter_id" value={f.id} /><input type="hidden" name="stay" value="1" />
                      <button className={opt(chosen("filtro", (a) => a.type === "filtro" && a.filter_id === f.id))}><span><b className="font-medium">{f.name}</b><span className="block text-xs text-muted">{describeConditions(f.conditions as Conditions)}</span></span></button>
                    </form>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Por etiqueta">
            {tags.length ? (
              <form action={saveAudience} className="flex flex-col gap-3">
                {hidden}<input type="hidden" name="type" value="etiquetas" /><input type="hidden" name="stay" value="1" />
                <div className="flex flex-wrap gap-2">{tags.map((t) => check("tags", t.tag, `${t.tag} (${t.n})`, audience?.type === "etiquetas" && audience.tags.includes(t.tag)))}</div>
                <button className={`${ghostButtonClass} self-start`}>Usar estas etiquetas</button>
              </form>
            ) : <p className="text-sm text-muted">Nenhum contato com etiqueta ainda. Coloque etiquetas no perfil do contato.</p>}
          </Card>
          {audience?.type === "novo" && (
            <Card title="Público criado nesta campanha" note="Continua valendo. Para um público novo, crie um filtro no Radar.">
              <p className="text-sm">{describeConditions(audience.conditions as Conditions) || "Sem condições"}</p>
            </Card>
          )}
          <Card title="Outro público?">
            <p className="text-sm text-muted">Quem monta público é o Radar. Crie um filtro lá e volte: ele já vem escolhido nesta campanha.</p>
            <Link href={`/c/${slug}/radar?campanha=${id}#novo-filtro`} className={`${ghostButtonClass} mt-3 inline-flex`}>Criar um filtro no Radar</Link>
          </Card>
        </div>
        <Card title="Quem vai receber" className="xl:sticky xl:top-20">
          {audience ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm">{preview.label}</p>
              <p className="font-display text-3xl font-semibold">{preview.rows.length}<span className="ml-1 text-sm font-normal text-muted">{plural(preview.rows.length, "contato", "contatos")}</span></p>
              {preview.optedOut > 0 && <p className="text-xs text-muted">{preview.optedOut} pediram para não receber mensagens e ficam de fora.</p>}
              <ul className="flex flex-col gap-1 text-sm">{preview.rows.slice(0, 8).map((r) => <li key={r.id} className="truncate">• {r.name ?? "Sem nome"}</li>)}</ul>
              {preview.rows.length > 8 && <p className="text-xs text-muted">e mais {preview.rows.length - 8}…</p>}
              <Link href={`${base}?passo=4`} className={`${buttonClass} text-center ${preview.rows.length ? "" : "pointer-events-none opacity-50"}`}>Avançar para o disparo</Link>
            </div>
          ) : <p className="text-sm text-muted">Escolha uma lista, um filtro ou etiquetas ao lado.</p>}
        </Card>
      </div>
    );
  }

  // Passo 4 da campanha de e-mail ---------------------------------------------------------------
  async function StepEmailDispatch() {
    const admin = createAdminClient();
    const [{ data: t }, preview, sender, { data: machine }] = await Promise.all([
      c!.email_template_id ? admin.from("email_templates").select("name, subject, body, button_label").eq("id", c!.email_template_id).eq("client_id", client.id).maybeSingle() : Promise.resolve({ data: null }),
      draft && audience ? previewAudience(admin, client.id, audience) : Promise.resolve(null),
      getSender(admin, client.id),
      admin.from("automations").select("id").eq("campaign_id", id).eq("client_id", client.id).maybeSingle(),
    ]);
    const { data: runs } = machine ? await admin.from("automation_runs").select("status").eq("automation_id", machine.id).eq("client_id", client.id).limit(5000) : { data: [] as { status: string }[] };
    const byStatus = new Map<string, number>();
    for (const r of runs ?? []) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
    const problem = emailServiceProblem() ?? senderProblem(sender, senderPolicy(), client.slug);
    const missing = [!t && "o template (passo 1)", !audience && "o público (passo 3)"].filter(Boolean);
    return (
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title="Como vai chegar" note="Exemplo com um contato fictício">
          <div className="flex flex-col gap-2 rounded-xl border border-line bg-ground p-3 text-sm">
            <span className="text-xs text-muted">Assunto</span>
            <b>{t ? renderTemplate(t.subject, exampleVars) : "—"}</b>
            <p className="whitespace-pre-wrap">{t ? renderTemplate(t.body, exampleVars) : "—"}</p>
            {t?.button_label && <span className="w-fit rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white">{t.button_label}</span>}
          </div>
          <p className="mt-2 text-xs text-muted">O e-mail sai com o remetente e a logo da empresa, e com o link para deixar de receber.</p>
        </Card>
        <Card title={draft ? "Disparo" : "Resultado"}>
          {draft ? (
            missing.length ? <p className="text-sm text-bad">Falta {missing.join(" e ")}.</p> : (
              <form action={dispatchCampaign} className="flex flex-col gap-3">
                {hidden}
                {problem && <p className="rounded-lg bg-warn-soft p-2 text-sm text-warn">{problem} <Link href={`/c/${slug}/campanhas/email-marketing`} className="underline">Abrir E-mail Marketing</Link></p>}
                <p className="text-sm">
                  {preview!.estimate.found} {plural(preview!.estimate.found, "contato", "contatos")} no público: <b>{preview!.estimate.willSend} vão receber</b>
                  {preview!.estimate.ineligible ? `; ${preview!.estimate.ineligible} ficam de fora (sem e-mail válido, descadastrados ou pediram para sair)` : ""}.
                </p>
                {preview!.estimate.truncated && <p className="text-xs text-warn">O público é grande: cada rodada envia só para os mais recentes (o limite aparece em E-mail Marketing).</p>}
                <label className="flex items-center gap-2 text-sm"><input type="radio" name="when" value="agora" defaultChecked /> Enviar agora</label>
                <label className="flex flex-wrap items-center gap-2 text-sm"><input type="radio" name="when" value="agendar" /> Agendar para <input type="datetime-local" name="scheduled_for" className={inputClass} /></label>
                <p className="text-xs text-muted">Os e-mails saem aos poucos, respeitando o horário de silêncio, o teto diário e a pausa entre e-mails de marketing para o mesmo contato. Quem se descadastrou nunca recebe.</p>
                <button className={`${buttonClass} self-start`} disabled={!preview!.estimate.willSend || !!problem}>🚀 Disparar campanha</button>
              </form>
            )
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              <p>{c!.recipients ?? 0} {plural(c!.recipients ?? 0, "contato estimado", "contatos estimados")}{c!.queued_at ? ` · colocada na fila em ${when(c!.queued_at)}` : ""}{c!.status === "agendada" && c!.scheduled_for ? ` · envio a partir de ${when(c!.scheduled_for)}` : ""}.</p>
              <ul className="grid grid-cols-2 gap-2">
                {Object.entries(EMAIL_RUN_LABEL).map(([k, v]) => <li key={k} className="rounded-lg bg-ground px-3 py-2"><span className="block text-xs text-muted">{v}</span><b className="text-lg">{byStatus.get(k) ?? 0}</b></li>)}
              </ul>
              <p className="text-xs text-muted">Cada e-mail aparece como enviado, pulado (com o motivo) ou não enviado. O detalhe fica no histórico da campanha.</p>
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
            {!draft && c!.status !== "cancelada" && <form action={cancelCampaign}>{hidden}<button className={`${ghostButtonClass} text-bad`}>Cancelar o que não saiu</button></form>}
            <form action={duplicateCampaign}>{hidden}<button className={ghostButtonClass}>Duplicar campanha</button></form>
            {draft && <form action={deleteCampaign}>{hidden}<button className={`${ghostButtonClass} text-muted`}>Excluir rascunho</button></form>}
          </div>
        </Card>
      </div>
    );
  }

  // Passo 4 ---------------------------------------------------------------------------------------
  async function StepDispatch() {
    if (isEmail) return <StepEmailDispatch />;
    const [preview, { data: tasks }, { data: qrChannels }, { data: qrLimits }] = await Promise.all([
      draft ? audienceRows(client.id, audience, 2000) : Promise.resolve(null),
      draft ? Promise.resolve({ data: [] as { status: string }[] }) : supabase.from("crm_tasks").select("status").eq("client_id", client.id).eq("campaign_id", id),
      supabase.from("channels").select("id").eq("client_id", client.id).eq("kind", "whatsapp_gateway").eq("status", "conectado"),
      supabase.from("channel_bulk_limits").select("channel_id, daily_limit").eq("client_id", client.id),
    ]);
    // F60: aviso do ritmo no WhatsApp por QR (estimativa pelo canal de cada contato; com mais de um número, vale o menor limite).
    const qrIds = (qrChannels ?? []).map((x) => x.id as string);
    const qrLimit = qrIds.length ? Math.min(...qrIds.map((cid) => (qrLimits ?? []).find((l) => l.channel_id === cid)?.daily_limit ?? BULK_DAILY_DEFAULT)) : BULK_DAILY_DEFAULT;
    const qrNotice = preview ? qrCampaignNotice(preview.rows.filter((r) => r.channel === "whatsapp_gateway").length, qrLimit) : null;
    const byStatus = new Map<string, number>();
    for (const t of tasks ?? []) byStatus.set(t.status, (byStatus.get(t.status) ?? 0) + 1);
    const missing = [!c!.message && "a mensagem (passo 1)", !audience && "o público (passo 3)"].filter(Boolean);
    return (
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card title="Como vai chegar" note="Exemplo com um contato fictício">
          <div className="flex flex-col gap-2 rounded-2xl bg-[#e7ddd3] p-3">
            <div className="ml-auto flex max-w-[85%] flex-col gap-1 rounded-xl bg-[#d9fdd3] p-2 text-sm text-[#111b21] shadow-sm">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {c!.art_id && <img src={img(c!.art_id)} alt="Arte da campanha" className="aspect-square w-full rounded-lg object-cover" />}
              <p className="whitespace-pre-wrap">{c!.message ? renderTemplate(c!.message, exampleVars) : "—"}</p>
            </div>
          </div>
        </Card>
        <Card title={draft ? "Disparo" : "Resultado"}>
          {draft ? (
            missing.length ? <p className="text-sm text-bad">Falta {missing.join(" e ")}.</p> : (
              <form action={dispatchCampaign} className="flex flex-col gap-3">
                {hidden}
                <p className="text-sm">{preview!.label}: <b>{preview!.rows.length} {plural(preview!.rows.length, "contato", "contatos")}</b>{preview!.optedOut ? ` (${preview!.optedOut} fora por pedirem para não receber)` : ""}.</p>
                {preview!.rows.length > 0 && (
                  <p className="text-xs text-muted">
                    Vai para: {Object.entries(preview!.rows.reduce<Record<string, number>>((m, r) => { m[r.channel] = (m[r.channel] ?? 0) + 1; return m; }, {}))
                      .sort((a, b) => b[1] - a[1]).map(([k, n]) => `${CHANNEL_LABEL[k] ?? k} (${n})`).join(" · ")}
                  </p>
                )}
                {qrNotice && <p className="rounded-lg bg-warn-soft p-2 text-sm text-warn">{qrNotice}</p>}
                <label className="flex items-center gap-2 text-sm"><input type="radio" name="when" value="agora" defaultChecked /> Enviar agora</label>
                <label className="flex flex-wrap items-center gap-2 text-sm"><input type="radio" name="when" value="agendar" /> Agendar para <input type="datetime-local" name="scheduled_for" className={inputClass} /></label>
                <p className="text-xs text-muted">Cada contato recebe pelo canal em que fala com a empresa, com o próprio nome. A Naya respeita o horário silencioso e quem pediu para não receber.</p>
                <button className={`${buttonClass} self-start`} disabled={!preview!.rows.length}>🚀 Disparar campanha</button>
              </form>
            )
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              <p>{c!.recipients ?? 0} {plural(c!.recipients ?? 0, "contato", "contatos")}{c!.queued_at ? ` · colocada na fila em ${when(c!.queued_at)}` : ""}{c!.status === "agendada" && c!.scheduled_for ? ` · envio a partir de ${when(c!.scheduled_for)}` : ""}.</p>
              <ul className="grid grid-cols-2 gap-2">
                {Object.entries(TASK_LABEL).map(([k, v]) => <li key={k} className="rounded-lg bg-ground px-3 py-2"><span className="block text-xs text-muted">{v}</span><b className="text-lg">{byStatus.get(k) ?? 0}</b></li>)}
              </ul>
              <p className="text-xs text-muted">As mensagens saem quando os canais estiverem conectados (Configurações › Canais).</p>
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
            {!draft && c!.status !== "cancelada" && <form action={cancelCampaign}>{hidden}<button className={`${ghostButtonClass} text-bad`}>Cancelar o que não saiu</button></form>}
            <form action={duplicateCampaign}>{hidden}<button className={ghostButtonClass}>Duplicar campanha</button></form>
            {draft && <form action={deleteCampaign}>{hidden}<button className={`${ghostButtonClass} text-muted`}>Excluir rascunho</button></form>}
          </div>
        </Card>
      </div>
    );
  }
}
