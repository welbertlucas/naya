import Link from "next/link";
import { notFound } from "next/navigation";
import { sendToAudience, setSurveyStatus } from "../../actions";
import { CopyButton } from "@/components/copy-button";
import { Card, ChannelBadge, NoAccess, Notice, buttonClass, ghostButtonClass } from "@/components/ui";
import { tagsInUse } from "@/lib/campaigns";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { qrDataUrl } from "@/lib/qr";
import { countList, SMART_LISTS } from "@/lib/radar";
import { canDistribute } from "@/lib/survey-rules";
import { createClient } from "@/lib/supabase/server";

// Compartilhamento da pesquisa: link público + QR Code + material de divulgação (modo anônimo — pensado
// pra uso físico/QR na academia) ou envio para audiência (modo identificado — reaproveita Audience/crm_filters,
// sem sistema de segmentação novo).
export default async function ShareSurveyPage({ params, searchParams }: PageProps<"/c/[slug]/nps/pesquisas/[id]/compartilhar">) {
  const { slug, id } = await params;
  const { aviso } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const client = await getClientBySlug(slug);
  if (!hasPerm(await myPerms(client.id), "nps")) return <NoAccess area="Pesquisas (NPS)" />;
  const supabase = await createClient();
  const { data: survey } = await supabase.from("surveys").select("id, name, mode, status, token").eq("id", id).eq("client_id", client.id).maybeSingle();
  if (!survey) notFound();
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const publicUrl = `${site}/p/${survey.token}`;
  const qrSrc = survey.mode === "anonima" ? await qrDataUrl(publicUrl) : null;
  const hidden = <><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} /></>;

  return (
    <div className="flex flex-col gap-5">
      <nav className="flex gap-2 text-sm">
        <Link href={`/c/${slug}/nps`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Visão geral</Link>
        <Link href={`/c/${slug}/nps/pesquisas`} className="rounded-lg bg-ink px-3 py-1.5 font-medium text-white">Pesquisas</Link>
        <Link href={`/c/${slug}/nps/respostas`} className="rounded-lg px-3 py-1.5 hover:bg-ground">Respostas</Link>
      </nav>
      <Notice message={aviso} />
      <div className="flex flex-col">
        <Link href={`/c/${slug}/nps/pesquisas/${id}/editar`} className="text-xs text-muted hover:text-accent">← Voltar para a pesquisa</Link>
        <h2 className="font-display text-xl font-semibold">Compartilhar: {survey.name}</h2>
      </div>
      {!canDistribute(survey.status) ? (
        <Card title={survey.status === "rascunho" ? "Publique a pesquisa para compartilhar" : "Pesquisa não está ativa"}>
          <p className="text-sm text-muted">
            {survey.status === "rascunho"
              ? "Esta pesquisa ainda é um rascunho. Link, QR Code, material de divulgação e envio para audiência só ficam disponíveis depois de publicada."
              : "Esta pesquisa não está mais ativa — reabra para voltar a compartilhar ou enviar."}
          </p>
          <form action={setSurveyStatus} className="mt-3">
            {hidden}<input type="hidden" name="status" value="ativa" /><input type="hidden" name="back" value="editor" />
            <button className={buttonClass}>{survey.status === "rascunho" ? "📣 Publicar pesquisa" : "Reabrir pesquisa"}</button>
          </form>
        </Card>
      ) : survey.mode === "anonima" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Link público">
            <div className="flex flex-col gap-3">
              <code className="break-all rounded-lg bg-ground px-3 py-2 text-xs">{publicUrl}</code>
              <p className="text-xs text-muted">Qualquer pessoa com o link pode responder, mesmo sem ser cliente cadastrado.</p>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={publicUrl} className="rounded-lg bg-[#6C5CE0] px-4 py-2 text-sm font-medium text-white hover:bg-[#5A49CC]" />
                <a href={publicUrl} target="_blank" rel="noreferrer" className={ghostButtonClass}>Abrir pré-visualização</a>
              </div>
            </div>
          </Card>
          <Card title="QR Code" note="Ideal para recepção, totem ou impressos">
            <div className="flex flex-col items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrSrc!} alt="QR Code da pesquisa" width={180} height={180} className="rounded-xl border border-line" />
              <a href={qrSrc!} download={`qr-${survey.name}.png`} className="w-full rounded-lg bg-[#6C5CE0] px-4 py-2 text-center text-sm font-medium text-white hover:bg-[#5A49CC]">Baixar QR em alta resolução</a>
            </div>
          </Card>
          <Card title="Pôster para impressão" note="Pronto pra imprimir em A4, com QR code e a identidade da empresa" className="lg:col-span-2">
            <div className="flex flex-wrap items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/c/${slug}/nps/pesquisas/${id}/poster`} alt="Material de divulgação" className="w-full max-w-[180px] rounded-xl border border-line" />
              <a href={`/c/${slug}/nps/pesquisas/${id}/poster?dl=1`} className="rounded-lg bg-[#6C5CE0] px-4 py-2 text-sm font-medium text-white hover:bg-[#5A49CC]">Gerar pôster (PDF)</a>
            </div>
          </Card>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_300px]">
          <Card title="Enviar para audiência" note="Cada contato recebe um link só dele, pela fila de mensagens já usada nas campanhas">
            <SendForm hidden={hidden} />
          </Card>
          <ConnectedChannels />
        </div>
      )}
    </div>
  );

  async function ConnectedChannels() {
    const { data: channels } = await supabase.from("channels").select("kind, status").eq("client_id", client.id).eq("active", true).order("kind");
    return (
      <Card title="Canais de envio" note="por onde a Naya entrega">
        <ul className="flex flex-col gap-2.5">
          {(channels ?? []).map((c) => (
            <li key={c.kind} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2">
              <ChannelBadge kind={c.kind} />
              <span className={`ml-auto text-xs font-medium ${c.status === "conectado" ? "text-ok" : "text-muted"}`}>{c.status === "conectado" ? "Conectado" : "Desconectado"}</span>
            </li>
          ))}
          {!(channels ?? []).length && <li className="text-sm text-muted">Nenhum canal configurado ainda.</li>}
        </ul>
      </Card>
    );
  }

  async function SendForm({ hidden: h }: { hidden: React.ReactNode }) {
    const [counts, { data: filters }, tags] = await Promise.all([
      Promise.all(SMART_LISTS.map((l) => countList(client.id, l.apply))),
      supabase.from("crm_filters").select("id, name").eq("client_id", client.id).order("name"),
      tagsInUse(client.id),
    ]);
    return (
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-2 text-sm font-medium">Listas prontas do Radar</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {SMART_LISTS.map((l, i) => (
              <form action={sendToAudience} key={l.key}>{h}<input type="hidden" name="type" value="lista" /><input type="hidden" name="list" value={l.key} />
                <button className="flex w-full items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-left text-sm hover:border-accent"><span>{l.title}</span><span className="text-xs text-muted">{counts[i]}</span></button>
              </form>
            ))}
            <form action={sendToAudience}>{h}<input type="hidden" name="type" value="todos" /><button className="flex w-full items-center rounded-lg border border-line px-3 py-2 text-left text-sm hover:border-accent">Todos os contatos</button></form>
          </div>
        </div>
        {(filters ?? []).length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium">Filtros salvos no Radar</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(filters ?? []).map((f) => (
                <form action={sendToAudience} key={f.id}>{h}<input type="hidden" name="type" value="filtro" /><input type="hidden" name="filter_id" value={f.id} />
                  <button className="flex w-full items-center rounded-lg border border-line px-3 py-2 text-left text-sm hover:border-accent">{f.name}</button>
                </form>
              ))}
            </div>
          </div>
        )}
        {tags.length > 0 && (
          <form action={sendToAudience} className="flex flex-col gap-2">
            {h}<input type="hidden" name="type" value="etiquetas" />
            <p className="text-sm font-medium">Por etiqueta</p>
            <div className="flex flex-wrap gap-2">{tags.map((t) => <label key={t.tag} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs"><input type="checkbox" name="tags" value={t.tag} />{t.tag} ({t.n})</label>)}</div>
            <button className={`${ghostButtonClass} self-start`}>Enviar para estas etiquetas</button>
          </form>
        )}
        <p className="text-xs text-muted">Cada contato recebe uma mensagem com o link individual dele. Quem já pediu para não receber mensagens fica de fora.</p>
      </div>
    );
  }
}
