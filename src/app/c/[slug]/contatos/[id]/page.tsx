import Link from "next/link";
import { emailSender } from "@/lib/questionnaire-sender";
import { ContactQuestionnaires, type ContactAssignment } from "@/components/contact-questionnaires";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { createNpsInvite, deleteContact, deleteMemory, updateContactProfile } from "../../actions";
import { DeleteContactForm } from "@/components/delete-contact-form";
import { CopyButton } from "@/components/copy-button";
import { AddressFields } from "@/components/address-fields";
import { NpsBadge } from "@/components/nps-badge";
import { Card, ChannelBadge, Empty, Field, ghostButtonClass, Kpi, Notice, PageHeader, Pill, buttonClass, inputClass } from "@/components/ui";
import { APPOINTMENT_STATUS, CHANNEL_LABEL, CONVERSATION_STATUS } from "@/lib/channels";
import { formatCpf } from "@/lib/cnpj";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatInt, formatTime } from "@/lib/format";
import { incompleteLead } from "@/lib/lead-rules";
import { contactProfile, contactSummary } from "@/lib/metrics";
import { PIPELINE } from "@/lib/radar";
import { createClient } from "@/lib/supabase/server";
import { isModuleOff } from "@/lib/module-access-data";

const SOURCE: Record<string, string> = { anuncio: "Anúncio", organico: "Orgânico (chegou sozinho)", indicacao: "Indicação", site: "Site", importado: "Importado", outro: "Outro" };
const REF_STATUS: Record<string, { label: string; tone: "muted" | "brand" | "ok" }> = {
  lead: { label: "Ainda não agendou", tone: "muted" }, agendou: { label: "Agendou", tone: "brand" }, compareceu: { label: "Foi atendido", tone: "ok" },
};
const age = (b: string) => {
  const [y, m, d] = b.split("-").map(Number);
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  return now.getFullYear() - y - (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d) ? 1 : 0);
};
const phoneBR = (p: string) => (p.length === 13 ? `(${p.slice(2, 4)}) ${p.slice(4, 9)}-${p.slice(9)}` : `(${p.slice(2, 4)}) ${p.slice(4, 8)}-${p.slice(8)}`);

export default async function Cliente({ params, searchParams }: PageProps<"/c/[slug]/contatos/[id]">) {
  const { slug, id } = await params;
  const { aviso, pesquisa } = await searchParams;
  const client = await getClientBySlug(slug);
  const agendaOff = await isModuleOff(client.id, "agenda", "ui:contato"); // Agenda desligada (módulo): sem o card de agendamentos nem o próximo horário
  const supabase = await createClient();
  const { data: c } = await supabase.from("contacts").select("id, merged_into, merged_at, merged_by_name, needs_review, name, phone, email, cpf, source, tags, consent_at, opted_out_at, created_at, birthday, assigned_to, temperature, pipeline_stage, notes, cep, street, street_number, complement, neighborhood, city, first_contact_at, first_contact_channel").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!c) notFound();
  const [s, p, perms, { data: ids }, { data: appts }, { data: convs }, { data: memory }, { data: nps }] = await Promise.all([
    contactSummary(id), contactProfile(id), myPerms(client.id),
    supabase.from("contact_identities").select("channel_kind, external_id").eq("contact_id", id),
    supabase.from("appointments").select("id, starts_at, status, offerings:offerings!appointments_offering_id_fkey(name), professionals:professionals!appointments_professional_id_fkey(name)").eq("contact_id", id).order("starts_at", { ascending: false }).limit(20),
    supabase.from("conversations").select("id, status, last_message_at, channels:channels!conversations_channel_id_fkey(kind)").eq("contact_id", id).order("last_message_at", { ascending: false }),
    supabase.from("contact_memory").select("id, fact, created_at").eq("contact_id", id).order("created_at", { ascending: false }),
    supabase.from("nps_responses").select("score, comment, created_at").eq("contact_id", id).order("created_at", { ascending: false }).limit(5),
  ]);
  // Questionários: só o estado por contato (nunca as respostas). Aparece para quem gerencia os modelos.
  const canQuestionnaires = hasPerm(perms, "questionarios");
  const [{ data: qAssignments }, { data: qOptions }] = canQuestionnaires ? await Promise.all([
    supabase.from("questionnaire_assignments").select("id, status, created_at, answered_at, questionnaires:questionnaires!questionnaire_assignments_questionnaire_id_fkey(name), questionnaire_versions:questionnaire_versions!questionnaire_assignments_version_id_fkey(version)").eq("contact_id", id).order("created_at", { ascending: false }).limit(20),
    supabase.from("questionnaires").select("id, name").eq("client_id", client.id).eq("status", "ativo").not("current_version_id", "is", null).order("name"),
  ]) : [{ data: [] }, { data: [] }];
  const qSender = canQuestionnaires ? await emailSender(supabase, client.id, slug) : { own: false, address: "" };
  // Canal WhatsApp disponível para este contato (só existe envio por onde já há conversa conectada).
  const waConversation = canQuestionnaires && (convs ?? []).some((v) => (v.channels as unknown as { kind: string } | null)?.kind === "whatsapp");
  const merged = c.merged_into as string | null;
  const { data: mergedInto } = merged ? await supabase.from("contacts").select("id, name").eq("id", merged).eq("client_id", client.id).maybeSingle() : { data: null };
  const canEdit = hasPerm(perms, "clientes") && !merged;
  const canDelete = hasPerm(perms, "excluir_contatos") && !merged; // só pelo cadastro ativo: o mesclado é excluído junto com ele // cadastro mesclado fica só para consulta (histórico preservado)
  const canEmail = hasPerm(perms, "automacoes") && !merged;
  const canChat = hasPerm(perms, "conversas"); // F57: sem a permissão, a lista de atendimentos aparece sem link (a tela de Conversas mostraria "sem acesso")
  const { data: emailSends } = canEmail
    ? await supabase.from("email_individual_sends").select("id, to_email, subject, status, error, created_at, sent_by_name").eq("contact_id", id).eq("kind", "individual").order("created_at", { ascending: false }).limit(10)
    : { data: [] };
  const refs = p.referrals;
  const attended = refs.filter((r) => r.attended);
  const address = [[c.street, c.street_number].filter(Boolean).join(", "), c.complement, c.neighborhood, c.city].filter(Boolean).join(" · ");

  return (
    <>
      <Link href={`/c/${slug}/contatos`} className="mb-2 inline-block text-sm text-accent">← Contatos</Link>
      <PageHeader
        eyebrow={client.name}
        title={c.name ?? "Sem nome"}
        subtitle={<span className="flex flex-wrap items-center gap-3">{(ids ?? []).map((i) => <ChannelBadge key={i.channel_kind} kind={i.channel_kind} />)}{c.phone && <span>{phoneBR(c.phone)}</span>}{c.email && <span>{c.email}</span>}{incompleteLead(c) && <Pill tone="muted">Cadastro incompleto</Pill>}{c.needs_review && !merged && <Pill tone="muted">Conferir cadastro</Pill>}</span>}
        actions={
          <>
            {canEdit && <Link href={`/c/${slug}/contatos/mesclar?a=${id}`} className={ghostButtonClass}>Mesclar com outro contato</Link>}
            {canEmail && <Link href={`/c/${slug}/campanhas/email-marketing/individual?contato=${id}`} className={ghostButtonClass}>✉️ Enviar E-mail</Link>}
            {convs?.[0] && !merged && canChat && <Link href={`/c/${slug}/conversas?c=${convs[0].id}`} className={ghostButtonClass}>💬 Entrar em contato</Link>}
          </>
        }
      />
      <Notice message={aviso} />
      {merged && (
        <div role="status" className="mb-4 rounded-xl border border-line bg-surface p-4 text-sm">
          <b>Este contato foi mesclado em {mergedInto ? <Link href={`/c/${slug}/contatos/${mergedInto.id}`} className="text-accent underline">{mergedInto.name ?? "Contato sem nome"}</Link> : "outro contato"}.</b>
          <p className="mt-1 text-muted">Ele ficou arquivado só para guardar o histórico de questionários{c.merged_at ? ` (mesclado em ${formatDay(c.merged_at)}${c.merged_by_name ? ` por ${c.merged_by_name}` : ""})` : ""}. Conversas, agendamentos e demais dados já estão no contato principal.</p>
        </div>
      )}
      {typeof pesquisa === "string" && /^[0-9a-f]{64}$/.test(pesquisa) && (() => {
        const url = `${(process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "")}/pesquisa/${pesquisa}`;
        const first = (c.name ?? "").split(" ")[0];
        const text = `Oi${first ? `, ${first}` : ""}! Aqui é da ${client.name}. Como foi o seu atendimento? Leva menos de 1 minuto: ${url}`;
        const wa = c.phone ? `https://wa.me/${c.phone}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
        return (
          <div role="status" className="mb-4 flex flex-col gap-2 rounded-xl border border-accent bg-accent-soft p-4 text-sm">
            <b>Link da pesquisa de satisfação criado.</b>
            <code className="break-all rounded-lg bg-surface px-3 py-2 text-xs">{url}</code>
            <div className="flex flex-wrap gap-3">
              <CopyButton text={url} label="Copiar link" className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white" />
              <a href={wa} target="_blank" rel="noreferrer" className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs hover:border-accent">Enviar pelo WhatsApp</a>
              {c.email && <a href={`mailto:${c.email}?subject=${encodeURIComponent(`Como foi seu atendimento na ${client.name}?`)}&body=${encodeURIComponent(text)}`} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs hover:border-accent">Enviar por e-mail</a>}
            </div>
          </div>
        );
      })()}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {!agendaOff && <Kpi label="Visitas" value={formatInt(s.visits)} hint={s.last_visit ? `última em ${formatDay(s.last_visit)}` : undefined} />}
        {!agendaOff && <Kpi label="Faltas" value={formatInt(s.no_shows)} />}
        {!agendaOff && <Kpi label="Próximo horário" value={s.next_appointment ? formatDay(s.next_appointment) : "—"} hint={s.next_appointment ? formatTime(s.next_appointment) : undefined} />}
        <Kpi label="Nota de satisfação" value={p.nps_last === null ? "—" : String(p.nps_last)} hint={p.nps_count > 1 ? `média ${String(p.nps_avg).replace(".", ",")} em ${p.nps_count} respostas` : p.nps_last_at ? `em ${formatDay(p.nps_last_at)}` : "ainda não respondeu"} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Origem">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Como chegou</dt><dd>{SOURCE[c.source] ?? c.source}</dd>
            <dt className="text-muted">Primeiro canal</dt><dd>{p.first_channel ? CHANNEL_LABEL[p.first_channel] ?? p.first_channel : "—"}</dd>
            <dt className="text-muted">Indicado por</dt>
            <dd>{p.referred_by ? <><Link href={`/c/${slug}/contatos/${p.referred_by.contact_id}`} className="text-accent hover:underline">{p.referred_by.name ?? "Sem nome"}</Link> <span className="text-muted">(código {p.referred_by.code}, {formatDay(p.referred_by.at)})</span></> : "Ninguém"}</dd>
            <dt className="text-muted">Chegou em</dt><dd>{formatDay(c.created_at)}</dd>
            <dt className="text-muted">Primeiro contato</dt><dd data-primeiro-contato>{c.first_contact_at ? `${formatDay(c.first_contact_at)}, quando escreveu pelo ${CHANNEL_LABEL[c.first_contact_channel ?? ""] ?? c.first_contact_channel ?? "canal"}` : "ainda não escreveu"}</dd>
          </dl>
        </Card>
        <Card title="Pessoal" actions={<form action={createNpsInvite.bind(null, slug, id)}><button className="text-xs font-medium text-accent hover:underline">Enviar pesquisa de satisfação</button></form>}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Nascimento</dt><dd>{c.birthday ? `${c.birthday.split("-").reverse().join("/")} (${age(c.birthday)} anos)` : "—"}</dd>
            <dt className="text-muted">Endereço</dt><dd>{address || "—"}{c.cep ? <span className="block text-xs text-muted">CEP {c.cep.replace(/(\d{5})(\d{3})/, "$1-$2")}</span> : null}</dd>
            <dt className="text-muted">Satisfação</dt><dd>{p.nps_last === null ? "Ainda não respondeu" : <NpsBadge score={p.nps_last} />}</dd>
          </dl>
        </Card>
        <Card title="Indicações" note={p.referral_code ? `código ${p.referral_code}` : undefined}>
          <div className="mb-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-ground py-2"><b className="block text-lg">{refs.length}</b><span className="text-[11px] text-muted">indicou</span></div>
            <div className="rounded-lg bg-ground py-2"><b className="block text-lg text-ok">{attended.length}</b><span className="text-[11px] text-muted">foram atendidos</span></div>
            <div className="rounded-lg bg-ground py-2"><b className="block text-lg">{refs.length - attended.length}</b><span className="text-[11px] text-muted">ainda não</span></div>
          </div>
          {refs.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {refs.map((r) => (
                <li key={r.contact_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <Link href={`/c/${slug}/contatos/${r.contact_id}`} className="truncate hover:text-accent">{r.name ?? "Sem nome"}</Link>
                  <Pill tone={REF_STATUS[r.status]?.tone ?? "muted"}>{REF_STATUS[r.status]?.label ?? r.status}</Pill>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">{p.referral_code ? "Ainda não indicou ninguém." : "Não participa do Indique e ganhe."} <Link href={`/c/${slug}/campanhas/indicacoes`} className="text-accent hover:underline">Campanhas › Indicações</Link></p>}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="O que a Naya lembra">
          <p className="mb-3 text-xs text-muted">Preferências e histórico tirados das conversas. Nunca dados de saúde. Apague quando o cliente pedir.</p>
          {memory?.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {memory.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>{m.fact}</span>
                  {canEdit && <form action={deleteMemory.bind(null, slug, id, m.id)}><button className="text-xs text-bad hover:underline">Apagar</button></form>}
                </li>
              ))}
            </ul>
          ) : <Empty>Nada guardado ainda.</Empty>}
        </Card>

        {canQuestionnaires && <ContactQuestionnaires slug={slug} contact={{ id, name: c.name, email: c.email, hasWhatsapp: waConversation, optedOut: !!c.opted_out_at }} assignments={(qAssignments ?? []) as unknown as ContactAssignment[]} options={(qOptions ?? []) as { id: string; name: string }[]} sender={qSender} />}

        {canEmail && (
          <Card title="E-mail Marketing" note="envios individuais feitos a este contato">
            {emailSends?.length ? (
              <ul className="flex flex-col divide-y divide-line">
                {emailSends.map((e) => (
                  <li key={e.id} className="flex flex-col gap-0.5 py-2 text-sm">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="truncate">{e.subject}</span>
                      <Pill tone={e.status === "enviado" ? "ok" : e.status === "falhou" ? "bad" : "muted"}>{e.status === "enviado" ? "Enviado" : e.status === "falhou" ? "Falhou" : "Enviando"}</Pill>
                    </span>
                    <span className="text-xs text-muted">Envio individual · para {e.to_email} · {formatDay(e.created_at)} {formatTime(e.created_at)}{e.sent_by_name ? ` · ${e.sent_by_name}` : ""}</span>
                    {e.error && <span className="text-xs text-bad">{e.error}</span>}
                  </li>
                ))}
              </ul>
            ) : <Empty>Nenhum e-mail individual enviado.</Empty>}
          </Card>
        )}

        <Card title="Conversas">
          <ul className="flex flex-col divide-y divide-line">
            {(convs ?? []).map((v) => (
              <li key={v.id} className="py-2">
                {canChat ? (
                  <Link href={`/c/${slug}/conversas?c=${v.id}`} className="flex items-center justify-between gap-3 text-sm hover:text-accent">
                    <ChannelBadge kind={(v.channels as unknown as { kind: string } | null)?.kind ?? ""} />
                    <span className="text-muted">{CONVERSATION_STATUS[v.status]} · {formatDay(v.last_message_at)}</span>
                  </Link>
                ) : (
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <ChannelBadge kind={(v.channels as unknown as { kind: string } | null)?.kind ?? ""} />
                    <span className="text-muted">{CONVERSATION_STATUS[v.status]} · {formatDay(v.last_message_at)}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>

        {!agendaOff && hasPerm(perms, "agenda") && <Card title="Agendamentos">
          {appts?.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {appts.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>{formatDay(a.starts_at)} {formatTime(a.starts_at)} · {(a.offerings as unknown as { name: string } | null)?.name ?? "Atendimento"} · {(a.professionals as unknown as { name: string } | null)?.name ?? ""}</span>
                  <Pill tone={a.status === "compareceu" ? "ok" : a.status === "faltou" ? "bad" : a.status === "cancelado" ? "muted" : "brand"}>{APPOINTMENT_STATUS[a.status]}</Pill>
                </li>
              ))}
            </ul>
          ) : <Empty>Nenhum agendamento.</Empty>}
        </Card>}

        <Card title="Dados de relacionamento" note="usados no Radar e nas mensagens">
          <form action={updateContactProfile} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={id} />
            <Field label="Aniversário"><input type="date" name="birthday" defaultValue={c.birthday ?? ""} disabled={!canEdit} className={inputClass} /></Field>
            <Field label="E-mail"><input type="email" name="email" defaultValue={c.email ?? ""} disabled={!canEdit} className={inputClass} /></Field>
            <Field label="CPF"><input name="cpf" defaultValue={c.cpf ? formatCpf(c.cpf) : ""} placeholder="000.000.000-00" disabled={!canEdit} className={inputClass} /></Field>
            <Field label="Responsável"><input name="assigned_to" defaultValue={c.assigned_to ?? ""} placeholder="Ex.: Juliana (recepção)" disabled={!canEdit} className={inputClass} /></Field>
            <Field label="Temperatura">
              <select name="temperature" defaultValue={c.temperature ?? ""} disabled={!canEdit} className={inputClass}>
                <option value="">Automática</option><option value="quente">Quente</option><option value="morno">Morno</option><option value="frio">Frio</option>
              </select>
            </Field>
            <Field label="Etapa no funil (Radar)">
              <select name="pipeline_stage" defaultValue={c.pipeline_stage ?? ""} disabled={!canEdit} className={inputClass}>
                <option value="">Automática</option>
                {Object.entries(PIPELINE).filter(([k]) => !agendaOff || k !== "agendado" || c.pipeline_stage === k).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </Field>
            <Field label="Etiquetas (separadas por vírgula)" className="sm:col-span-2"><input name="tags" defaultValue={(c.tags as string[]).join(", ")} placeholder="vip, interessado" disabled={!canEdit} className={inputClass} /></Field>
            <AddressFields cityLabel="Cidade" disabled={!canEdit} initial={{ cep: c.cep ?? "", street: c.street ?? "", street_number: c.street_number ?? "", complement: c.complement ?? "", neighborhood: c.neighborhood ?? "", city: c.city ?? "" }} />
            <Field label="Observações" className="sm:col-span-2"><textarea name="notes" rows={2} defaultValue={c.notes ?? ""} disabled={!canEdit} className={inputClass} /></Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="opt_out" defaultChecked={!!c.opted_out_at} disabled={!canEdit} /> Não quer receber mensagens automáticas</label>
            {canEdit && <div className="sm:col-span-2"><button className={buttonClass}>Salvar</button></div>}
          </form>
        </Card>

        <Card title="Cadastro e pesquisas de satisfação">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Aceitou contato</dt><dd>{c.consent_at ? `Sim, em ${formatDay(c.consent_at)}` : "Ainda não registrado"}</dd>
            <dt className="text-muted">Mensagens automáticas</dt><dd>{c.opted_out_at ? "Pediu para não receber" : "Recebe"}</dd>
            {(nps ?? []).map((n, i) => <Fragment key={i}><dt className="text-muted">Nota {n.score} · {formatDay(n.created_at)}</dt><dd>{n.comment ? `“${n.comment}”` : "Sem comentário"}</dd></Fragment>)}
          </dl>
        </Card>

        {canDelete && (
          <Card title="Excluir contato (LGPD)" note="Não dá para desfazer.">
            <p className="mb-3 text-sm text-muted">
              Apaga o cadastro e os dados ligados a este contato: agendamentos, tarefas, satisfação, pesquisas, questionários, indicações, memória da IA e a foto.
              As conversas, as mensagens e as notas continuam no histórico, identificadas como “Contato excluído”.
            </p>
            <DeleteContactForm action={deleteContact.bind(null, slug, id)} />
          </Card>
        )}
      </div>
    </>
  );
}
