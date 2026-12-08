import { Fragment } from "react";
import Link from "next/link";
import { addNote, assumeConversation, closeConversation, deleteNote, replyAsStaff, returnToAi, sendStaffAudio, suggestReply, translateConversation } from "../actions";
import { ConversationComposer } from "@/components/conversation-composer";
import { ConversationTags } from "@/components/conversation-tags";
import { TemperatureSelect } from "@/components/temperature-select";
import { tagsInUse } from "@/lib/campaigns";
import { CopyButton } from "@/components/copy-button";
import { Avatar, ChannelBadge, Empty, GlobeIcon, LockIcon, Pill } from "@/components/ui";
import { TeamChatMenu } from "@/components/team-chat-menu";
import { UnreadButton } from "@/components/unread-button";
import { RefreshButton } from "@/components/refresh-button";
import { ScrollToBottom } from "@/components/scroll-to-bottom";
import { FilterRow } from "@/components/filter-row";
import { CHANNEL_LABEL, CONVERSATION_STATUS, LEGACY_CHANNEL_NOTICE, channelName, isLegacyChannel } from "@/lib/channels";
import { conversationLang, languageName } from "@/lib/conversation-lang";
import { getClientBySlug, getUser, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatTime } from "@/lib/format";
import { ADAPTERS } from "@/lib/channels/registry";
import { replyWindowState, windowNotice } from "@/lib/channels/reply-window";
import { contactSummary, waitingReply } from "@/lib/metrics";
import { createClient } from "@/lib/supabase/server";
import { translatorConfigured } from "@/lib/translate";

const STATUS_FILTERS = [
  { key: "todas", label: "Todas" }, { key: "nao_lidas", label: "Não lidas" }, { key: "minhas", label: "Minhas conversas" }, { key: "espera", label: "Esperando" },
  { key: "humano", label: "Com a equipe" }, { key: "ia", label: "Com a IA" }, { key: "encerrada", label: "Encerradas" },
];
// O Telegram foi encerrado: some da tela (filtro, lista e contagens). As conversas antigas continuam no banco.
const CHANNELS = ["whatsapp", "instagram"];
const HIDDEN_CHANNEL = "telegram";
const SOURCE: Record<string, string> = { anuncio: "Anúncio", organico: "Orgânico", indicacao: "Indicação", site: "Site", importado: "Importado", outro: "Outro" };

type Row = {
  id: string; status: string; assignee: string | null; protocol: string | null; close_reason: string | null; closed_by_name: string | null; last_message_at: string; unread_at: string | null; contact_id: string | null;
  contacts: { name: string | null; photo_path: string | null; tags: string[]; source: string | null; temperature: string | null} | null;
  channels: { kind: string } | null;
};
// Contato excluído (LGPD): a conversa fica como histórico, sem contato. Aparece assim em toda a tela.
const DELETED_CONTACT = "Contato excluído";

type Msg = { id: number; conversation_id: string; direction: string; author: string; author_user: string | null; body: string; created_at: string; delivery_status: string; kind: string; media_path: string | null; transcript: string | null; translation: string | null; payload: { lang_code?: string; language?: string; delivery_error?: string } | null };
type Note = { id: string; conversation_id: string; user_id: string | null; author_name: string | null; body: string; created_at: string };

export default async function Conversations({ params, searchParams }: PageProps<"/c/[slug]/conversas">) {
  const { slug } = await params;
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "todas";
  const canal = typeof sp.canal === "string" && CHANNELS.includes(sp.canal) ? sp.canal : null;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const user = await getUser();
  // Abrir a conversa a marca como lida (e as outras do mesmo contato). Fica antes das consultas da lista e dos contadores, para o filtro
  // "Não lidas" já sair sem ela. Sem permissão ou com erro, nada muda e a marca continua aparecendo (a regra de acesso do banco decide).
  const openId = typeof sp.c === "string" && /^[0-9a-f-]{36}$/i.test(sp.c) ? sp.c : null;
  if (openId) {
    const { data: oc } = await supabase.from("conversations").select("contact_id").eq("id", openId).eq("client_id", client.id).maybeSingle();
    const clear = supabase.from("conversations").update({ unread_at: null }).eq("client_id", client.id).not("unread_at", "is", null);
    await (oc?.contact_id ? clear.eq("contact_id", oc.contact_id) : clear.eq("id", openId));
  }
  const base0 = () => supabase.from("conversations").select("id, channels:channels!conversations_channel_id_fkey!inner(kind)", { count: "exact", head: true }).eq("client_id", client.id).neq("channels.kind", HIDDEN_CHANNEL);
  const [perms, waiting, tags, cTodas, cIa, cHumano, cEncerrada, cMinhas, cNaoLidas, members] = await Promise.all([
    myPerms(client.id), waitingReply(client.id), tagsInUse(client.id),
    base0().then((r) => r.count ?? 0),
    base0().eq("status", "ia").then((r) => r.count ?? 0),
    base0().eq("status", "humano").then((r) => r.count ?? 0),
    base0().eq("status", "encerrada").then((r) => r.count ?? 0),
    base0().eq("assignee", user.id).neq("status", "encerrada").then((r) => r.count ?? 0),
    base0().not("unread_at", "is", null).then((r) => r.count ?? 0),
    supabase.from("members").select("user_id, name").eq("client_id", client.id).then((r) => r.data ?? []),
  ]);
  const waitingIds = new Set(waiting.map((w) => w.conversation_id));
  // Chat da equipe (item do painel de canais): grupos e mensagens novas de cada um. Mesma consulta da própria tela do Chat da equipe.
  const [{ data: teamRoomRows }, { data: teamUnreadRows }] = await Promise.all([
    supabase.from("team_rooms").select("id, name, is_general").eq("client_id", client.id).order("is_general", { ascending: false }).order("name"),
    supabase.rpc("team_unread", { target: client.id }),
  ]);
  const teamRooms = (teamRoomRows ?? []) as { id: string; name: string; is_general: boolean }[];
  const teamUnreadBy = new Map(((teamUnreadRows ?? []) as { room_id: string; unread: number }[]).map((r) => [r.room_id, Number(r.unread)]));
  const teamUnreadTotal = [...teamUnreadBy.values()].reduce((a, b) => a + b, 0);
  // Nome de quem assumiu (não "Com a equipe" genérico) e de quem mandou cada mensagem da equipe.
  const nameByUser = new Map(members.map((m) => [m.user_id, m.name]));
  const whoStatus = (r: { status: string; assignee: string | null }) => (r.status === "humano" ? (nameByUser.get(r.assignee ?? "") ?? "Equipe") : CONVERSATION_STATUS[r.status]);
  // Números da barra de filtros (contagem geral, sem levar em conta busca/etiqueta em uso agora).
  const counts: Record<string, number> = { todas: cTodas, nao_lidas: cNaoLidas, minhas: cMinhas, espera: waiting.length, humano: cHumano, ia: cIa, encerrada: cEncerrada };

  const etiqueta = typeof sp.etiqueta === "string" ? sp.etiqueta.slice(0, 30) : "";
  let q = supabase.from("conversations").select("id, status, assignee, protocol, close_reason, closed_by_name, last_message_at, unread_at, contact_id, contacts:contacts!conversations_contact_id_fkey" + (etiqueta ? "!inner" : "") + "(name, photo_path, tags, source, temperature), channels:channels!conversations_channel_id_fkey!inner(kind)").eq("client_id", client.id).order("last_message_at", { ascending: false }).limit(240);
  q = q.neq("channels.kind", HIDDEN_CHANNEL);
  if (canal) q = q.eq("channels.kind", canal);
  // Busca única por protocolo, nome, telefone ou CPF (os dois últimos comparados só pelos números). O PostgREST não
  // filtra uma tabela relacionada (contacts.name) dentro de um "or"; por isso acha os contatos antes, à parte.
  const busca = typeof sp.busca === "string" ? sp.busca.trim().slice(0, 60) : "";
  const buscaDigits = busca.replace(/\D/g, "");
  if (busca) {
    const safe = busca.replace(/[%,()]/g, "");
    const byContact = [`name.ilike.%${safe}%`];
    if (buscaDigits.length >= 3) byContact.push(`phone.ilike.%${buscaDigits}%`, `cpf.ilike.%${buscaDigits}%`);
    const { data: matches } = await supabase.from("contacts").select("id").eq("client_id", client.id).or(byContact.join(",")).limit(200);
    const ids = (matches ?? []).map((m) => m.id);
    const parts = [`protocol.ilike.%${safe}%`, ...(ids.length ? [`contact_id.in.(${ids.join(",")})`] : [])];
    q = q.or(parts.join(","));
  }
  if (etiqueta) q = q.contains("contacts.tags", [etiqueta]);
  if (["ia", "humano", "encerrada"].includes(status)) q = q.eq("status", status);
  // Minhas: as que eu assumi (ou respondi) e ainda não foram encerradas.
  if (status === "nao_lidas") q = q.not("unread_at", "is", null);
  if (status === "minhas") q = q.eq("assignee", user.id).neq("status", "encerrada");
  if (status === "espera") q = q.in("id", waitingIds.size ? [...waitingIds] : ["00000000-0000-0000-0000-000000000000"]);
  const { data } = await q;
  // Uma linha por contato: a conversa mais recente (a lista vem ordenada). O histórico dos atendimentos anteriores abre junto, no próprio chat.
  const keyOf = (r: { id: string; contact_id: string | null }) => r.contact_id ?? `sem-contato:${r.id}`;
  const seenContacts = new Set<string>();
  const rows = ((data ?? []) as unknown as Row[]).filter((r) => (seenContacts.has(keyOf(r)) ? false : (seenContacts.add(keyOf(r)), true))).slice(0, 80);
  // Prévia da última mensagem de cada conversa (nome + hora em cima, prévia embaixo, como no WhatsApp Web).
  const { data: previewRows } = rows.length ? await supabase.rpc("conversation_previews", { ids: rows.map((r) => r.id) }) : { data: [] };
  const previews = new Map((previewRows ?? []).map((p: { conversation_id: string; preview: string; is_out: boolean }) => [p.conversation_id, p]));

  const selectedId = typeof sp.c === "string" ? sp.c : null;
  const selected = selectedId ? rows.find((r) => r.id === selectedId) ?? null : null;
  const { data: sel } = selectedId && !selected
    ? await supabase.from("conversations").select("id, status, assignee, protocol, close_reason, closed_by_name, last_message_at, unread_at, contact_id, contacts:contacts!conversations_contact_id_fkey(name, photo_path, tags, source, temperature), channels:channels!conversations_channel_id_fkey(kind)").eq("id", selectedId).eq("client_id", client.id).maybeSingle()
    : { data: null };
  // Abriu uma conversa antiga (link do perfil do contato)? Mostra o contato pela conversa mais recente dele, com o histórico todo.
  const base0Conv = (selected ?? (sel as unknown as Row | null));
  const conv = base0Conv ? rows.find((r) => keyOf(r) === keyOf(base0Conv)) ?? base0Conv : null;
  // Todos os atendimentos do contato (mais antigo primeiro): as mensagens deles formam um histórico só.
  const { data: threadData } = conv && conv.contact_id
    ? await supabase.from("conversations").select("id, protocol, channels:channels!conversations_channel_id_fkey(kind)").eq("client_id", client.id).eq("contact_id", conv.contact_id).order("created_at")
    : { data: [] };
  // F57: o resumo que a IA escreve ao passar para a equipe é conteúdo da conversa; vem pela função que exige a permissão Conversas.
  const { data: summaryRows } = conv ? await supabase.rpc("conversation_summaries", { target: client.id, ids: [conv.id] }) : { data: [] };
  const convSummary = ((summaryRows ?? []) as { summary: string | null }[])[0]?.summary ?? null;
  const thread = (threadData ?? []) as unknown as { id: string; protocol: string | null; channels: { kind: string } | null }[];
  const threadIds = thread.length ? thread.map((t) => t.id) : conv ? [conv.id] : [];
  const [{ data: msgs }, { data: notes }, { data: quick }, { data: reasons }, { data: me }, contactInfo, { data: journeyData }] = conv
    ? await Promise.all([
        supabase.from("messages").select("id, conversation_id, direction, author, author_user, body, created_at, delivery_status, kind, media_path, transcript, translation, payload").in("conversation_id", threadIds).order("created_at").order("id"),
        supabase.from("conversation_notes").select("id, conversation_id, user_id, author_name, body, created_at").in("conversation_id", threadIds).order("created_at"),
        supabase.from("quick_replies").select("shortcut, title, body, image_url").eq("client_id", client.id).order("shortcut"),
        supabase.from("close_reasons").select("name").eq("client_id", client.id).eq("active", true).order("sort"),
        supabase.rpc("my_name", { target: client.id }),
        conv.contact_id ? contactSummary(conv.contact_id) : Promise.resolve(null),
        conv.contact_id ? supabase.rpc("contact_journey", { contact: conv.contact_id }) : Promise.resolve({ data: null }),
      ])
    : [{ data: null }, { data: null }, { data: null }, { data: null }, { data: null }, null, { data: null }];
  const journey = (journeyData ?? []) as { step: string; at: string }[];
  const canReply = hasPerm(perms, "conversas");
  const unreadIds = new Set(rows.filter((r) => r.unread_at).map((r) => r.id));
  // Conversa em outro idioma: a equipe vê o português e pode responder com tradução automática.
  const current = ((msgs ?? []) as Msg[]).filter((m) => m.conversation_id === conv?.id); // tradução vale só para o atendimento atual
  const lang = conv ? conversationLang(current) : null;
  // Janela de resposta do canal (Instagram): calculada pela última mensagem recebida do cliente. O servidor confere de novo no envio (core.deliverToChannel).
  const windowLimits = conv ? ADAPTERS[conv.channels?.kind ?? ""]?.replyWindow : undefined;
  const lastIn = current.filter((m) => m.direction === "in" && m.author === "contato").at(-1)?.created_at;
  const windowInfo = windowLimits ? replyWindowState(lastIn, windowLimits) : null;
  const windowMsg = windowInfo ? windowNotice(windowInfo, (iso) => `${formatDay(iso)} às ${formatTime(iso)}`) : null;
  const canTranslate = !!lang && translatorConfigured();
  const untranslated = current.some((m) => m.translation === null && m.author !== "sistema");
  const timeline = [
    ...((msgs ?? []) as Msg[]).map((m) => ({ kind: "msg" as const, at: m.created_at, m })),
    ...((notes ?? []) as Note[]).map((n) => ({ kind: "note" as const, at: n.created_at, n })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  // Áudios: link temporário (1 hora) para ouvir, gerado com as regras de acesso de quem está vendo.
  const audioPaths = ((msgs ?? []) as Msg[]).filter((m) => m.kind === "audio" && m.media_path).map((m) => m.media_path!);
  const { data: signed } = audioPaths.length ? await supabase.storage.from("conversas").createSignedUrls(audioPaths, 3600) : { data: [] };
  const audioUrl = new Map((signed ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
  // Fotos de perfil dos clientes: link temporário (1 hora), com as regras de acesso de quem está vendo.
  const photoPaths = [...new Set([...rows.map((r) => r.contacts?.photo_path), conv?.contacts?.photo_path].filter((x): x is string => !!x))];
  const { data: photoSigned } = photoPaths.length ? await supabase.storage.from("fotos-contatos").createSignedUrls(photoPaths, 3600) : { data: [] };
  const photoUrl = new Map((photoSigned ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
  const photoOf = (c: { photo_path: string | null } | null | undefined) => (c?.photo_path ? photoUrl.get(c.photo_path) ?? null : null);
  const myName = (me as string | null) ?? "";

  // Na lista, só o primeiro nome (cabe sempre, sem cortar); o nome completo (se houver) fica pra quando abre a conversa.
  const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;
  const base = `/c/${slug}/conversas`;
  const link = (over: Record<string, string | null>) => {
    const u = new URLSearchParams();
    const merged = { status, canal, etiqueta: etiqueta || null, c: selectedId, ...over };
    Object.entries(merged).forEach(([k, v]) => v && !(k === "status" && v === "todas") && u.set(k, v));
    const s = u.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm text-muted">{client.name}</p>
          <div className="flex items-center gap-1.5">
            <h1 className="font-display text-xl font-semibold">Conversas</h1>
            <RefreshButton compact />
          </div>
        </div>
      </div>

      {/* Celular e tablet: duas linhas de filtros que rolam de lado (o rail fino ao lado é só para telas grandes). */}
      <div className="mb-3 flex flex-col gap-2 lg:hidden">
        <FilterRow label="Situação" active={status}>
          {STATUS_FILTERS.map((f) => (
            <Link key={f.key} href={link({ status: f.key, c: null })} aria-current={status === f.key ? "true" : undefined} className={`rounded-full border px-3 py-1.5 text-sm ${status === f.key ? "border-accent bg-accent text-white" : "border-line bg-surface"}`}>
              {f.label}{counts[f.key] ? ` (${counts[f.key]})` : ""}
            </Link>
          ))}
        </FilterRow>
        <FilterRow label="Canal" active={canal ?? ""}>
          <Link href={link({ canal: null, c: null })} aria-current={!canal ? "true" : undefined} className={`rounded-full border px-3 py-1.5 text-sm ${!canal ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface"}`}>Todos os canais</Link>
          {CHANNELS.map((k) => (
            <Link key={k} href={link({ canal: k, c: null })} aria-current={canal === k ? "true" : undefined} className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${canal === k ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface"}`}>
              <ChannelBadge kind={k} short /> {CHANNEL_LABEL[k]}
            </Link>
          ))}
          <Link href={`/c/${slug}/equipe`} className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm">Chat da equipe{teamUnreadTotal ? ` (${teamUnreadTotal})` : ""}</Link>
        </FilterRow>
      </div>

      <div className={`grid grid-cols-1 gap-3 lg:h-[calc(100vh-160px)] lg:grid-cols-[max-content_280px_1fr] ${conv ? "2xl:grid-cols-[max-content_280px_1fr_240px]" : ""}`}>
        {/* Largura automática (max-content): o mais fina possível sem cortar o nome dos filtros. */}
        <aside className="hidden flex-col gap-0.5 overflow-y-auto lg:flex">
          {STATUS_FILTERS.map((f) => (
            <Link key={f.key} href={link({ status: f.key, c: null })} className={`flex items-center justify-between gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] ${status === f.key ? "bg-accent-soft font-medium text-accent-ink" : "text-muted hover:bg-ground hover:text-ink"}`}>
              <span>{f.label}</span>
              <span className="text-xs tabular-nums opacity-70">{counts[f.key]}</span>
            </Link>
          ))}
          <div className="my-1.5 h-px bg-line" />
          <Link href={link({ canal: null, c: null })} className={`whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] ${!canal ? "bg-accent-soft font-medium text-accent-ink" : "text-muted hover:bg-ground hover:text-ink"}`}>Todos os canais</Link>
          {CHANNELS.map((k) => (
            <Link key={k} href={link({ canal: k, c: null })} className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] ${canal === k ? "bg-accent-soft font-medium text-accent-ink" : "text-muted hover:bg-ground hover:text-ink"}`}>
              <ChannelBadge kind={k} short /> {CHANNEL_LABEL[k]}
            </Link>
          ))}
          {/* Chat da equipe: logo abaixo dos canais, fechado; ao clicar abre os grupos. */}
          <TeamChatMenu slug={slug} rooms={teamRooms} unread={teamUnreadTotal} unreadByRoom={Object.fromEntries(teamUnreadBy)} />
        </aside>

        <div className={`flex min-h-0 flex-col gap-2 lg:h-full ${conv ? "hidden lg:flex" : "flex"}`}>
          <div className="flex flex-col gap-2">
            <form action={base} className="flex items-center">
              {status !== "todas" && <input type="hidden" name="status" value={status} />}
              {canal && <input type="hidden" name="canal" value={canal} />}
              {etiqueta && <input type="hidden" name="etiqueta" value={etiqueta} />}
              <input name="busca" defaultValue={busca} placeholder="Nome, telefone, CPF ou protocolo" aria-label="Buscar por nome, telefone, CPF ou protocolo" className="w-full rounded-full border border-line bg-surface px-3 py-1.5 text-sm" />
            </form>
            {tags.length > 0 && (
              <form action={base} className="flex items-center gap-1">
                {status !== "todas" && <input type="hidden" name="status" value={status} />}
                {canal && <input type="hidden" name="canal" value={canal} />}
                <select name="etiqueta" defaultValue={etiqueta} aria-label="Filtrar por etiqueta" className="w-full rounded-full border border-line bg-surface px-3 py-1.5 text-sm">
                  <option value="">Todas as etiquetas</option>
                  {tags.map((t) => <option key={t.tag} value={t.tag}>#{t.tag} ({t.n})</option>)}
                </select>
                <button className="shrink-0 rounded-full border border-line px-2 py-1.5 text-xs text-muted hover:text-accent">Filtrar</button>
              </form>
            )}
          </div>
          <ul className="flex max-h-[70vh] flex-1 flex-col overflow-y-auto rounded-2xl border border-line bg-surface lg:max-h-none lg:min-h-0">
            {rows.length === 0 && <li className="p-4"><Empty>Nenhuma conversa com esse filtro.</Empty></li>}
            {rows.map((r) => {
              const p = previews.get(r.id) as { preview: string; is_out: boolean } | undefined;
              return (
                <li key={r.id} className="group relative border-b border-line last:border-0">
                  {/* Como no WhatsApp Web: nome + hora em cima, canal + prévia da última mensagem + status embaixo. */}
                  <Link href={link({ c: r.id })} className={`flex items-start gap-3 px-3 py-2.5 ${r.id === conv?.id ? "bg-[#f0f2f5]" : "hover:bg-[#f5f6f6]"}`}>
                    <Avatar name={r.contacts?.name ?? "?"} src={photoOf(r.contacts)} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-start justify-between gap-2">
                        {/* Sem "truncate": o nome do contato nunca é cortado, mesmo que quebre em duas linhas. */}
                        <span className={`min-w-0 flex-1 break-words ${unreadIds.has(r.id) ? "font-bold" : "font-medium"}`}>{unreadIds.has(r.id) && <span className="mr-1.5 inline-block size-2 rounded-full bg-[var(--color-icon)] align-middle" title="Não lida" role="img" aria-label="Não lida" />}{r.contact_id === null ? DELETED_CONTACT : r.contacts?.name ? firstName(r.contacts.name) : "Sem nome"}</span>
                        <span className="shrink-0 text-xs text-muted">{formatDay(r.last_message_at)} {formatTime(r.last_message_at)}</span>
                      </span>
                      <span className="flex items-center gap-1.5">
                        <ChannelBadge kind={r.channels?.kind ?? ""} short />
                        <span className="min-w-0 flex-1 truncate text-sm text-muted">{p ? `${p.is_out ? "Você: " : ""}${p.preview}` : ""}</span>
                        {waitingIds.has(r.id) ? <Pill tone="bad">Esperando</Pill> : <Pill tone={r.status === "humano" ? "warn" : r.status === "ia" ? "brand" : "muted"}>{whoStatus(r)}</Pill>}
                      </span>
                      {(r.contacts?.tags ?? []).length > 0 && (
                        <span className="flex flex-wrap gap-1">
                          {(r.contacts?.tags ?? []).slice(0, 2).map((t) => <span key={t} className="rounded-full bg-ground px-1.5 text-[11px] text-muted">#{t}</span>)}
                        </span>
                      )}
                    </span>
                  </Link>
                  {canReply && r.id !== conv?.id && <UnreadButton slug={slug} id={r.id} unread={unreadIds.has(r.id)} variant="row" />}
                </li>
              );
            })}
          </ul>
        </div>

        {conv ? (
          <section className="flex min-h-[60vh] flex-col overflow-hidden rounded-2xl border border-line bg-surface lg:h-full lg:min-h-0">
            {/* Cabeçalho fino, no estilo do WhatsApp Web: uma linha com avatar+nome+ações, outra com canal/status/etiquetas/protocolo. */}
            <header className="flex flex-col gap-1 border-b border-line bg-[#f0f2f5] px-4 py-2">
              <div className="flex items-start gap-3">
                <Link href={link({ c: null })} className="text-sm text-accent lg:hidden">←</Link>
                <Avatar name={conv.contacts?.name ?? "?"} size="size-9 text-xs" src={photoOf(conv.contacts)} />
                {/* Nome completo aqui (sem "truncate"): na lista mostra só o primeiro nome, mas aberto o chat pode mostrar tudo. */}
                {conv.contact_id ? (
                  <Link href={`/c/${slug}/contatos/${conv.contact_id}`} className="min-w-[7rem] flex-1 break-words font-display text-base font-semibold leading-tight hover:text-accent">{conv.contacts?.name ?? "Sem nome"}</Link>
                ) : (
                  <span className="min-w-0 flex-1 break-words font-display text-base font-semibold leading-tight text-muted">{DELETED_CONTACT}</span>
                )}
                {canReply && conv.contact_id && (
                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                    {canReply && <UnreadButton slug={slug} id={conv.id} unread={false} goTo={link({ c: null })} variant="header" />}
                    {conv.status !== "humano" && <form action={assumeConversation.bind(null, slug, conv.id)}><button className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs hover:bg-ground">Assumir</button></form>}
                    {conv.status === "humano" && <form action={returnToAi.bind(null, slug, conv.id)}><button className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs hover:bg-ground">Devolver p/ IA</button></form>}
                    {conv.status !== "encerrada" && (
                      <form action={closeConversation.bind(null, slug, conv.id)} className="flex items-center gap-1">
                        <select name="reason" required defaultValue="" aria-label="Motivo do encerramento" className="rounded-lg border border-line bg-surface px-1.5 py-1 text-xs">
                          <option value="" disabled>Motivo…</option>
                          {(reasons ?? []).map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
                        </select>
                        <button className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs hover:bg-ground">Encerrar</button>
                      </form>
                    )}
                  </div>
                )}
              </div>
              <details className="group pl-12 text-xs text-muted" data-conversation-details>
                {/* Recolhido por padrão: só canal e status; protocolo, etiquetas e temperatura aparecem ao expandir (mais espaço para as mensagens). */}
                <summary className="flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
                  <span>{channelName(conv.channels?.kind ?? "")} · {whoStatus(conv)}{conv.status === "encerrada" && conv.close_reason ? ` (${conv.close_reason}${conv.closed_by_name ? `, por ${conv.closed_by_name}` : ""})` : ""}</span>
                  <span className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] hover:bg-ground">
                    <span className="group-open:hidden">detalhes</span><span className="hidden group-open:inline">recolher</span>
                    <svg viewBox="0 0 16 16" className="size-3 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" /></svg>
                  </span>
                </summary>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  {conv.protocol && <span className="flex items-center gap-1">Protocolo <b className="font-mono text-ink">{conv.protocol}</b> <CopyButton text={conv.protocol} label="copiar" /></span>}
                  {conv.contact_id ? (
                    <>
                      <ConversationTags key={conv.contact_id} slug={slug} contactId={conv.contact_id} initial={conv.contacts?.tags ?? []} suggestions={tags.map((t) => t.tag)} canEdit={canReply} />
                      <TemperatureSelect key={`${conv.contact_id}-temp`} slug={slug} contactId={conv.contact_id} initial={conv.contacts?.temperature ?? null} canEdit={canReply} />
                    </>
                  ) : <span>Histórico preservado: o contato foi excluído e não recebe mais mensagens.</span>}
                </div>
              </details>
            </header>
            {convSummary && <p className="mx-5 mt-4 rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn"><strong>Resumo para a equipe:</strong> {convSummary}</p>}
            {canTranslate && untranslated && (
              <form action={translateConversation.bind(null, slug, conv.id)} className="mx-5 mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-accent-soft px-3 py-2 text-sm">
                <span className="flex flex-1 items-center gap-1.5"><GlobeIcon /> Conversa em {languageName(lang!)}.</span>
                <button className="rounded-lg bg-accent px-3 py-1 text-xs font-medium text-white">Traduzir conversa para o português</button>
              </form>
            )}
            {/* Cores iguais às do WhatsApp: fundo bege, balão verde claro (nós) e branco (o cliente). */}
            <ol className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto bg-[#efeae2] px-8 py-6">
              {timeline.map((t, i) => {
                // Mais de um atendimento do mesmo contato: uma divisória marca onde cada um começa.
                const cid = t.kind === "msg" ? t.m.conversation_id : t.n.conversation_id;
                const prev = timeline[i - 1];
                const startsNew = thread.length > 1 && (!prev || (prev.kind === "msg" ? prev.m.conversation_id : prev.n.conversation_id) !== cid);
                const th = startsNew ? thread.find((x) => x.id === cid) : null;
                const divider = th ? (
                  <li key={`d${cid}`} className="self-center rounded-full bg-white/90 px-3 py-1 text-xs font-medium text-muted shadow-sm">
                    Atendimento {th.protocol ?? ""} · {channelName(th.channels?.kind ?? "") ?? th.channels?.kind ?? ""} · {formatDay(t.at)}
                  </li>
                ) : null;
                const item = (() => {
                if (t.kind === "note") {
                  const n = t.n;
                  return (
                    <li key={`n${n.id}`} className="flex min-w-0 max-w-[85%] flex-col gap-1 self-center rounded-xl border border-warn/40 bg-warn-soft px-4 py-2 text-sm">
                      <span className="flex items-center gap-1 text-xs font-semibold text-warn"><LockIcon size={12} /> Nota interna · {n.author_name ?? "Equipe"} · {formatDay(n.created_at)} {formatTime(n.created_at)}</span>
                      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{n.body}</p>
                      {n.user_id === user.id && <form action={deleteNote.bind(null, slug, n.id)} className="self-end"><button className="text-[11px] text-muted hover:text-bad">apagar</button></form>}
                    </li>
                  );
                }
                const m = t.m;
                return m.author === "sistema" ? (
                  <li key={m.id} className="max-w-[85%] self-center rounded-2xl bg-white/90 px-4 py-2 text-center text-xs text-muted shadow-sm">{m.body}</li>
                ) : (
                  <li key={m.id} className={`flex min-w-0 max-w-[75%] flex-col gap-1.5 ${m.direction === "in" ? "self-start" : "self-end items-end"}`}>
                    <span className={`whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg px-3 py-2 text-base leading-relaxed shadow-sm ${m.direction === "in" ? "rounded-tl-none bg-white text-[#111b21]" : "rounded-tr-none bg-[#d9fdd3] text-[#111b21]"}`}>
                      {m.kind === "audio" && m.media_path && audioUrl.get(m.media_path) ? (
                        <span className="flex flex-col gap-1"><audio src={audioUrl.get(m.media_path) ?? undefined} controls preload="none" className="h-9 max-w-[280px]" />{m.transcript && <span className="text-sm opacity-80">“{m.transcript}”</span>}</span>
                      ) : m.kind === "imagem" && m.media_path?.startsWith("https://") ? (
                        <span className="flex flex-col gap-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <a href={m.media_path} target="_blank" rel="noreferrer"><img src={m.media_path} alt="Imagem enviada" className="max-h-72 max-w-[300px] rounded-lg object-cover" /></a>
                          {m.body && <span>{m.body.replace(/^\*([^*\n]{1,80}):\*\n/, "$1:\n")}</span>}
                        </span>
                      ) : m.body.replace(/^\*([^*\n]{1,80}):\*\n/, "$1:\n")}
                    </span>
                    {m.translation && <span className="flex max-w-full items-start gap-1.5 whitespace-pre-wrap [overflow-wrap:anywhere] rounded-xl border border-dashed border-line bg-white/70 px-3 py-2 text-sm text-muted"><GlobeIcon size={13} /> {m.translation.replace(/^\*([^*\n]{1,80}):\*\n/, "$1:\n")}</span>}
                    <span className="text-xs text-muted">{m.author === "equipe" ? (nameByUser.get(m.author_user ?? "") ?? "Equipe") : ""} {formatDay(m.created_at)} {formatTime(m.created_at)}{m.direction === "out" && <DeliveryMark status={m.delivery_status} error={m.payload?.delivery_error} />}</span>
                  </li>
                );
                })();
                return <Fragment key={t.kind === "msg" ? `m${t.m.id}` : `n${t.n.id}`}>{divider}{item}</Fragment>;
              })}
              <li><ScrollToBottom scrollKey={conv.id} /></li>
            </ol>
            {isLegacyChannel(conv.channels?.kind) && <p className="px-4 pb-4 text-xs text-muted">{LEGACY_CHANNEL_NOTICE}</p>}
            {windowMsg && windowMsg.tone !== "info" && conv.status !== "encerrada" && (
              <p className={`mx-4 mb-2 rounded-lg px-3 py-2 text-xs ${windowMsg.tone === "block" ? "bg-bad/10 text-bad" : "bg-accent-soft text-ink"}`} role="status">{windowMsg.text}</p>
            )}
            {windowMsg?.tone === "info" && conv.status !== "encerrada" && <p className="px-4 pb-1 text-[11px] text-muted">{windowMsg.text}</p>}
            {/* Celular e tablet: a conversa abre no fim e o cabeçalho fica lá em cima, então voltar à lista e trocar quem atende ficam aqui. */}
            <div data-mobile-takeover className="flex items-center gap-3 border-t border-line bg-[#f0f2f5] px-3 py-2 lg:hidden">
              <Link href={link({ c: null })} className="flex min-h-11 shrink-0 items-center rounded-full px-2 text-sm font-medium text-accent">‹ Conversas</Link>
              {conv.contact_id && canReply && conv.status !== "encerrada" && (
                <>
                  <span className="min-w-0 flex-1 text-right text-xs text-muted">{whoStatus(conv)}</span>
                  <form action={(conv.status === "humano" ? returnToAi : assumeConversation).bind(null, slug, conv.id)}>
                    <button className="min-h-11 shrink-0 rounded-full border border-line bg-surface px-4 text-sm font-medium hover:bg-ground">{conv.status === "humano" ? "Devolver p/ IA" : "Assumir"}</button>
                  </form>
                </>
              )}
            </div>
            {conv.contact_id && canReply && conv.status !== "encerrada" && !isLegacyChannel(conv.channels?.kind) && windowInfo?.state !== "fechada" && (
              <ConversationComposer
                reply={replyAsStaff.bind(null, slug, conv.id)} note={addNote.bind(null, slug, conv.id)} suggest={suggestReply.bind(null, slug, conv.id)}
                audio={sendStaffAudio.bind(null, slug, conv.id)} clientId={client.id} conversationId={conv.id}
                quick={(quick ?? []) as { shortcut: string; title: string; body: string }[]}
                vars={{ primeiro_nome: (conv.contacts?.name ?? "").split(" ")[0] ?? "", nome: conv.contacts?.name ?? "", atendente: myName, empresa: client.name }}
                humanMode={conv.status === "humano"}
                initialText={(!!selectedId && threadIds.includes(selectedId)) && typeof sp.texto === "string" ? sp.texto.slice(0, 2000) : undefined}
                npsRef={(!!selectedId && threadIds.includes(selectedId)) && typeof sp.ref === "string" && /^(nps|survey):[0-9a-f-]{36}$/.test(sp.ref) ? sp.ref : undefined}
                translateTo={translatorConfigured() ? { default: lang && lang !== "auto" ? lang : null, defaultName: lang && lang !== "auto" ? languageName(lang) : null } : null}
              />
            )}
          </section>
        ) : (
          <div className="hidden place-items-center rounded-2xl border border-dashed border-line p-10 text-center text-muted lg:grid">Escolha uma conversa.</div>
        )}

        {/* Mais informações do contato (como no Motriz): só em telas bem largas, para não tomar espaço do chat nas demais. */}
        {conv && (
          <aside className="hidden w-[240px] shrink-0 flex-col gap-4 overflow-y-auto rounded-2xl border border-line bg-surface p-4 2xl:flex">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Contato</p>
              <div className="mt-2 flex items-center gap-2.5">
                <Avatar name={conv.contacts?.name ?? "?"} size="size-10 text-sm" src={photoOf(conv.contacts)} />
                <span className="min-w-0 flex-1 break-words font-display text-base font-semibold">{conv.contact_id === null ? DELETED_CONTACT : conv.contacts?.name ?? "Sem nome"}</span>
              </div>
              {conv.contact_id && <Link href={`/c/${slug}/contatos/${conv.contact_id}`} className="mt-1.5 inline-block text-xs text-accent hover:underline">Ver perfil completo</Link>}
            </div>
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-muted">Canal</dt><dd className="text-right">{channelName(conv.channels?.kind ?? "") ?? "—"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Origem</dt><dd className="text-right">{SOURCE[conv.contacts?.source ?? ""] ?? "—"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Visitas</dt><dd className="text-right">{contactInfo?.visits ?? 0}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Receita</dt><dd className="text-right">{contactInfo && contactInfo.revenue > 0 ? contactInfo.revenue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-muted">Última nota (NPS)</dt><dd className="text-right">{contactInfo?.last_nps ?? "—"}</dd></div>
            </dl>
            {journey.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Jornada</p>
                <ol className="flex flex-col gap-3">
                  {journey.map((step, i) => (
                    <li key={step.step} className="relative flex gap-2.5 pb-0.5 pl-0.5">
                      <span className="flex flex-col items-center">
                        <span className="size-2 shrink-0 rounded-full bg-accent" />
                        {i < journey.length - 1 && <span className="mt-0.5 w-px flex-1 bg-line" />}
                      </span>
                      <span className="-mt-1 flex flex-col pb-1">
                        <span className="text-sm font-medium">{step.step}</span>
                        <span className="text-xs text-muted">{formatDay(step.at)} · {formatTime(step.at)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </aside>
        )}
      </div>
    </>
  );
}

// Situação da entrega avisada pelo canal (WhatsApp): ✓ enviada, ✓✓ entregue, ✓✓ azul lida, ⚠️ não entregue.
function DeliveryMark({ status, error }: { status: string; error?: string }) {
  if (status === "falhou") return <span className="ml-1 text-bad" title={error ?? "O canal não entregou a mensagem"}>· não entregue{error ? `: ${error.slice(0, 160)}` : ""}</span>;
  if (status === "lida") return <span className="ml-1 text-[#53bdeb]" title="Lida">✓✓</span>;
  if (status === "entregue") return <span className="ml-1 text-muted" title="Entregue">✓✓</span>;
  return null;
}
