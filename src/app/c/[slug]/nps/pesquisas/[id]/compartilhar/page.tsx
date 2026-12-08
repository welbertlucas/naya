import Link from "next/link";
import { notFound } from "next/navigation";
import { sendToAudience, setSurveyStatus } from "../../actions";
import { CopyButton } from "@/components/copy-button";
import { Card, ChannelBadge, NoAccess, Notice, PageHeader, PersonIcon, Pill, RocketIcon, ghostButtonClass } from "@/components/ui";
import { audienceFromForm, type Audience } from "@/lib/campaign-audience";
import { audienceRows, tagsInUse } from "@/lib/campaigns";
import { contactsInsideInviteWindow, INVITE_WINDOW_DAYS } from "@/lib/invite-window";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { qrDataUrl } from "@/lib/qr";
import { countList, SMART_LISTS } from "@/lib/radar";
import { canDistribute } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";
import { permBlockedByModule } from "@/lib/module-access-data";
import { plural } from "@/lib/format";

const STATUS_TONE: Record<string, "brand" | "ok" | "warn" | "muted"> = { rascunho: "brand", ativa: "ok", encerrada: "warn", arquivada: "muted" };
const STATUS_LABEL: Record<string, string> = { rascunho: "Rascunho", ativa: "Ativa", encerrada: "Encerrada", arquivada: "Arquivada" };
// Canais que a fila mensagem_ia consegue entregar sozinha (deliverToChannel na conversa do contato). O chat do
const PUSH_CHANNELS = ["whatsapp", "instagram"];

// Compartilhamento da pesquisa. Link público/QR/pôster só funcionam numa pesquisa anônima (o token da própria
// pesquisa não aceita resposta direta no modo identificado — ver /p/[token]). Envio para audiência vale pros
// dois modos: cada contato recebe um convite com token próprio (survey_invites). O envio é em dois passos —
// escolher a audiência (fica na URL: ?tipo=lista&lista=...) e confirmar em "Enviar para N contatos" — pra um
// clique errado nunca disparar mensagem pra uma lista inteira.
export default async function ShareSurveyPage({ params, searchParams }: PageProps<"/c/[slug]/nps/pesquisas/[id]/compartilhar">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Pesquisas (NPS)" moduleOff={await permBlockedByModule(client.id, "nps", "tela")} />;
  const supabase = await createClient();
  const { data: survey } = await supabase.from("surveys").select("id, name, mode, status, token").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!survey) notFound();
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const publicUrl = `${site}/p/${survey.token}`;
  const qrSrc = survey.mode === "anonima" ? await qrDataUrl(publicUrl) : null;
  const hidden = <><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /></>;
  const distributable = canDistribute(survey.status);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        crumbs={[{ label: "Pesquisas", href: `/c/${slug}/nps/pesquisas` }, { label: survey.name, href: `/c/${slug}/nps/pesquisas/${id}/editar` }, { label: "Compartilhar" }]}
        title="Compartilhar pesquisa"
        pill={<Pill tone={STATUS_TONE[survey.status]}>{STATUS_LABEL[survey.status]}</Pill>}
        actions={<Link href={`/c/${slug}/nps/pesquisas/${id}/resultados`} className={ghostButtonClass}>Ver resultados</Link>}
      />
      <Notice message={aviso} />
      {!distributable ? (
        <Card title={survey.status === "rascunho" ? "Publique a pesquisa para compartilhar" : "Pesquisa não está ativa"}>
          <p className="text-sm text-muted">
            {survey.status === "rascunho"
              ? "Esta pesquisa ainda é um rascunho. Link, QR Code, material de divulgação e envio para audiência só ficam disponíveis depois de publicada."
              : "Esta pesquisa não está mais ativa — reabra para voltar a compartilhar ou enviar."}
          </p>
          <form action={setSurveyStatus} className="mt-3">
            {hidden}<input type="hidden" name="status" value="ativa" /><input type="hidden" name="back" value="editor" />
            <button className="flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-black">
              {survey.status === "rascunho" ? <><RocketIcon /> Publicar pesquisa</> : "Reabrir pesquisa"}
            </button>
          </form>
        </Card>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            <Card title="Link público">
              {survey.mode === "anonima" ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-2 rounded-lg border border-line bg-ground px-3 py-2.5">
                    <code className="min-w-0 flex-1 truncate text-xs">{publicUrl.replace(/^https?:\/\//, "")}</code>
                  </div>
                  <p className="text-xs text-muted">Qualquer pessoa com o link pode responder, mesmo sem ser cliente cadastrado.</p>
                  <div className="flex flex-wrap gap-2">
                    <CopyButton text={publicUrl} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink" />
                    <a href={`${publicUrl}?preview=1`} target="_blank" rel="noreferrer" className={ghostButtonClass}>Abrir pré-visualização</a>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <p className="text-sm text-muted">Pesquisa <b>identificada</b>: cada contato responde por um link só dele, enviado pela audiência abaixo — assim a resposta fica ligada ao contato. Para um link aberto, QR Code e pôster, mude o modo da pesquisa para Anônima.</p>
                  <div className="flex flex-wrap gap-2">
                    <a href={`${publicUrl}?preview=1`} target="_blank" rel="noreferrer" className={ghostButtonClass}>Abrir pré-visualização</a>
                    <Link href={`/c/${slug}/nps/pesquisas/${id}/editar`} className={ghostButtonClass}>Mudar modo</Link>
                  </div>
                </div>
              )}
            </Card>
            <Card title="Enviar para uma audiência">
              <p className="-mt-1 mb-3 text-sm text-muted">Usa os mesmos filtros de Campanhas — selecione um público e a Naya envia a cada contato por WhatsApp ou Telegram.</p>
              <AudiencePicker />
            </Card>
            <ConnectedChannels />
          </div>
          {survey.mode === "anonima" && (
            <div className="flex flex-col gap-4">
              <Card title="QR Code">
                <div className="flex flex-col items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrSrc!} alt="QR Code da pesquisa" width={150} height={150} className="rounded-xl border border-line p-2" />
                  <p className="text-xs text-muted">Ideal para recepção, totem ou impressos</p>
                  <a href={qrSrc!} download={`qr-${survey.name}.png`} className={`${ghostButtonClass} w-full text-center font-medium`}>Baixar QR em alta resolução</a>
                </div>
              </Card>
              <Card title="Pôster para impressão">
                <div className="flex items-start gap-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/c/${slug}/nps/pesquisas/${id}/poster`} alt="Pôster da pesquisa" className="w-32 shrink-0 rounded-xl border border-line" />
                  <div className="flex flex-col gap-3">
                    <p className="text-sm text-muted">Gera um PDF pronto para impressão em A4, com o QR code, o nome da pesquisa e a identidade da {client.name}.</p>
                    <a href={`/c/${slug}/nps/pesquisas/${id}/poster/pdf`} target="_blank" rel="noreferrer" className="rounded-lg bg-accent px-4 py-2 text-center text-sm font-medium text-white hover:bg-accent-ink">Gerar pôster (PDF)</a>
                    <a href={`/c/${slug}/nps/pesquisas/${id}/poster?dl=1`} className="text-center text-xs text-muted hover:text-ink hover:underline">ou baixar como imagem (PNG)</a>
                  </div>
                </div>
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );

  async function ConnectedChannels() {
    const { data: channels } = await supabase.from("channels").select("kind, status").eq("client_id", client.id).eq("active", true).order("kind");
    // Uma linha por tipo de canal (pode haver mais de uma conexão do mesmo tipo): conta como conectado se alguma estiver.
    const kinds = [...new Set((channels ?? []).map((c) => c.kind))];
    const connected = (kind: string) => (channels ?? []).some((c) => c.kind === kind && c.status === "conectado");
    return (
      <Card title="Canais de envio">
        <ul className="flex flex-col gap-2.5">
          {kinds.map((kind) => {
            const on = connected(kind);
            const push = PUSH_CHANNELS.includes(kind);
            return (
              <li key={kind} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5">
                <ChannelBadge kind={kind} />
                <span className="text-xs text-muted">
                  {!on ? "Desconectado" : push ? "Conectado · envio automático" : "Sem envio automático — quem conversa pelo site responde pelo link público"}
                </span>
                <span className="ml-auto">
                  {!on ? <Pill tone="muted">Inativo</Pill> : push ? <Pill tone="ok">Ativo</Pill> : <Pill tone="muted">Passivo</Pill>}
                </span>
              </li>
            );
          })}
          {!kinds.length && <li className="text-sm text-muted">Nenhum canal configurado ainda.</li>}
        </ul>
      </Card>
    );
  }

  async function AudiencePicker() {
    const sp = await searchParams;
    const pick = new FormData();
    if (typeof sp.tipo === "string") pick.set("type", sp.tipo);
    if (typeof sp.lista === "string") pick.set("list", sp.lista);
    if (typeof sp.filtro === "string") pick.set("filter_id", sp.filtro);
    for (const t of ([] as string[]).concat(sp.tags ?? [])) pick.append("tags", t);
    const chosen = pick.has("type") ? audienceFromForm(pick, SMART_LISTS.map((l) => l.key)) : null;
    const base = `/c/${slug}/nps/pesquisas/${id}/compartilhar`;

    if (chosen) {
      const [{ label, rows }, { data: invitedRows }] = await Promise.all([
        audienceRows(client.id, chosen, 2000),
        supabase.from("survey_invites").select("contact_id").eq("survey_id", id).not("contact_id", "is", null).limit(10000),
      ]);
      const invited = new Set((invitedRows ?? []).map((r) => r.contact_id));
      const fresh = rows.filter((r) => !invited.has(r.id));
      const inWindow = await contactsInsideInviteWindow(supabase, client.id, fresh.map((r) => r.id)).catch(() => new Set<string>());
      const pending = fresh.filter((r) => !inWindow.has(r.id)).length;
      return (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 rounded-lg border border-line px-3 py-2.5 text-sm">
            <PersonIcon size={14} /> <b>{label}</b> <span className="text-muted">· {rows.length} {plural(rows.length, "contato", "contatos")}</span>
          </div>
          {rows.length > fresh.length && <p className="text-xs text-muted">{rows.length - fresh.length} já receberam esta pesquisa e ficam de fora.</p>}
          {fresh.length > pending && <p className="text-xs text-muted">{fresh.length - pending} ainda dentro do intervalo de {INVITE_WINDOW_DAYS} dias desde a última pesquisa e ficam de fora.</p>}
          <div className="flex flex-wrap gap-2">
            <Link href={base} className={ghostButtonClass}>Trocar audiência</Link>
            <form action={sendToAudience}>
              {hiddenAudience(chosen)}
              <button disabled={!pending} className="rounded-lg bg-ink px-4 py-1.5 text-sm font-medium text-white hover:bg-black disabled:opacity-40">
                {pending ? `Enviar para ${pending} contato${pending === 1 ? "" : "s"}` : "Ninguém novo para enviar"}
              </button>
            </form>
          </div>
          <p className="text-xs text-muted">Cada contato recebe uma mensagem com o link individual dele. Quem pediu para não receber mensagens fica de fora.</p>
        </div>
      );
    }

    const [counts, { data: filters }, tags] = await Promise.all([
      Promise.all(SMART_LISTS.map((l) => countList(client.id, l.apply))),
      supabase.from("crm_filters").select("id, name").eq("client_id", client.id).order("name"),
      tagsInUse(client.id),
    ]);
    const option = "flex w-full items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-left text-sm hover:border-accent";
    return (
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-2 text-xs font-medium text-muted">Listas prontas do Radar</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {SMART_LISTS.map((l, i) => (
              <Link key={l.key} href={`${base}?tipo=lista&lista=${l.key}`} className={option}><span>{l.title}</span><span className="text-xs text-muted">{counts[i]}</span></Link>
            ))}
            <Link href={`${base}?tipo=todos`} className={option}>Todos os contatos</Link>
          </div>
        </div>
        {(filters ?? []).length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium text-muted">Filtros salvos no Radar</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(filters ?? []).map((f) => <Link key={f.id} href={`${base}?tipo=filtro&filtro=${f.id}`} className={option}>{f.name}</Link>)}
            </div>
          </div>
        )}
        {tags.length > 0 && (
          <form action={base} className="flex flex-col gap-2">
            <input type="hidden" name="tipo" value="etiquetas" />
            <p className="text-xs font-medium text-muted">Por etiqueta</p>
            <div className="flex flex-wrap gap-2">{tags.map((t) => <label key={t.tag} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs"><input type="checkbox" name="tags" value={t.tag} />{t.tag} ({t.n})</label>)}</div>
            <button className={`${ghostButtonClass} self-start`}>Usar estas etiquetas</button>
          </form>
        )}
      </div>
    );
  }

  function hiddenAudience(a: Audience) {
    return (
      <>
        {hidden}
        <input type="hidden" name="type" value={a.type} />
        {a.type === "lista" && <input type="hidden" name="list" value={a.list} />}
        {a.type === "filtro" && <input type="hidden" name="filter_id" value={a.filter_id} />}
        {a.type === "etiquetas" && a.tags.map((t) => <input key={t} type="hidden" name="tags" value={t} />)}
      </>
    );
  }
}
