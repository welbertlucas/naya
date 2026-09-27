import Link from "next/link";
import { assumeConversation, closeConversation, replyAsStaff, returnToAi } from "../actions";
import { ChannelBadge, Empty, PageHeader, Pill, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { CHANNEL_LABEL, CONVERSATION_STATUS } from "@/lib/channels";
import { getClientBySlug, hasPerm, myPerms } from "@/lib/data";
import { formatDay, formatTime } from "@/lib/format";
import { waitingReply } from "@/lib/metrics";
import { createClient } from "@/lib/supabase/server";

const STATUS_FILTERS = [
  { key: "todas", label: "Todas" }, { key: "espera", label: "Esperando" }, { key: "ia", label: "Com a IA" }, { key: "humano", label: "Com a equipe" }, { key: "encerrada", label: "Encerradas" },
];
const CHANNELS = ["whatsapp", "instagram", "site", "telegram"];

type Row = { id: string; status: string; summary: string | null; last_message_at: string; contact_id: string; contacts: { name: string | null } | null; channels: { kind: string } | null };
type Msg = { id: number; direction: string; author: string; body: string; created_at: string; delivery_status: string };

export default async function Conversations({ params, searchParams }: PageProps<"/c/[slug]/conversas">) {
  const { slug } = await params;
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "todas";
  const canal = typeof sp.canal === "string" && CHANNELS.includes(sp.canal) ? sp.canal : null;
  const client = await getClientBySlug(slug);
  const supabase = await createClient();
  const [perms, waiting] = await Promise.all([myPerms(client.id), waitingReply(client.id)]);
  const waitingIds = new Set(waiting.map((w) => w.conversation_id));

  let q = supabase.from("conversations").select("id, status, summary, last_message_at, contact_id, contacts:contacts!conversations_contact_id_fkey(name), channels:channels!conversations_channel_id_fkey!inner(kind)").eq("client_id", client.id).order("last_message_at", { ascending: false }).limit(80);
  if (canal) q = q.eq("channels.kind", canal);
  if (["ia", "humano", "encerrada"].includes(status)) q = q.eq("status", status);
  if (status === "espera") q = q.in("id", waitingIds.size ? [...waitingIds] : ["00000000-0000-0000-0000-000000000000"]);
  const { data } = await q;
  const rows = (data ?? []) as unknown as Row[];

  const selectedId = typeof sp.c === "string" ? sp.c : null;
  const selected = selectedId ? rows.find((r) => r.id === selectedId) ?? null : null;
  const { data: sel } = selectedId && !selected
    ? await supabase.from("conversations").select("id, status, summary, last_message_at, contact_id, contacts:contacts!conversations_contact_id_fkey(name), channels:channels!conversations_channel_id_fkey(kind)").eq("id", selectedId).eq("client_id", client.id).maybeSingle()
    : { data: null };
  const conv = (selected ?? (sel as unknown as Row | null));
  const { data: msgs } = conv ? await supabase.from("messages").select("id, direction, author, body, created_at, delivery_status").eq("conversation_id", conv.id).order("created_at").order("id") : { data: null };
  const canReply = hasPerm(perms, "conversas");

  const base = `/c/${slug}/conversas`;
  const link = (over: Record<string, string | null>) => {
    const u = new URLSearchParams();
    const merged = { status, canal, c: selectedId, ...over };
    Object.entries(merged).forEach(([k, v]) => v && !(k === "status" && v === "todas") && u.set(k, v));
    const s = u.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <>
      <PageHeader eyebrow={client.name} title="Conversas" subtitle="Todos os canais numa caixa de entrada só." />
      <div className="mb-4 flex flex-wrap gap-2">
        {STATUS_FILTERS.map((f) => (
          <Link key={f.key} href={link({ status: f.key, c: null })} className={`rounded-full border px-3 py-1 text-sm ${status === f.key ? "border-accent bg-accent text-white" : "border-line bg-surface"}`}>
            {f.label}{f.key === "espera" && waiting.length ? ` (${waiting.length})` : ""}
          </Link>
        ))}
        <span className="mx-1 hidden w-px bg-line sm:block" />
        <Link href={link({ canal: null, c: null })} className={`rounded-full border px-3 py-1 text-sm ${!canal ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface"}`}>Todos os canais</Link>
        {CHANNELS.map((k) => (
          <Link key={k} href={link({ canal: k, c: null })} className={`rounded-full border px-3 py-1 text-sm ${canal === k ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface"}`}>
            <ChannelBadge kind={k} />
          </Link>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_1fr]">
        <ul className={`flex max-h-[70vh] flex-col overflow-y-auto rounded-2xl border border-line bg-surface ${conv ? "hidden lg:flex" : ""}`}>
          {rows.length === 0 && <li className="p-4"><Empty>Nenhuma conversa com esse filtro.</Empty></li>}
          {rows.map((r) => (
            <li key={r.id} className="border-b border-line last:border-0">
              <Link href={link({ c: r.id })} className={`flex flex-col gap-1 px-4 py-3 ${r.id === conv?.id ? "bg-accent-soft" : "hover:bg-accent-soft/50"}`}>
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{r.contacts?.name ?? "Sem nome"}</span>
                  <span className="shrink-0 text-xs text-muted">{formatDay(r.last_message_at)} {formatTime(r.last_message_at)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <ChannelBadge kind={r.channels?.kind ?? ""} short />
                  {waitingIds.has(r.id) ? <Pill tone="bad">Esperando</Pill> : <Pill tone={r.status === "humano" ? "warn" : r.status === "ia" ? "brand" : "muted"}>{CONVERSATION_STATUS[r.status]}</Pill>}
                </span>
              </Link>
            </li>
          ))}
        </ul>

        {conv ? (
          <section className="flex min-h-[60vh] flex-col rounded-2xl border border-line bg-surface">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <Link href={link({ c: null })} className="mb-1 block text-sm text-accent lg:hidden">← Voltar</Link>
                <Link href={`/c/${slug}/clientes/${conv.contact_id}`} className="font-display text-lg font-semibold hover:text-accent">{conv.contacts?.name ?? "Sem nome"}</Link>
                <p className="text-sm text-muted">{CHANNEL_LABEL[conv.channels?.kind ?? ""]} · {CONVERSATION_STATUS[conv.status]}</p>
              </div>
              {canReply && (
                <div className="flex flex-wrap gap-2">
                  {conv.status !== "humano" && <form action={assumeConversation.bind(null, slug, conv.id)}><button className={ghostButtonClass}>Assumir conversa</button></form>}
                  {conv.status === "humano" && <form action={returnToAi.bind(null, slug, conv.id)}><button className={ghostButtonClass}>Devolver para a IA</button></form>}
                  {conv.status !== "encerrada" && <form action={closeConversation.bind(null, slug, conv.id)}><button className={ghostButtonClass}>Encerrar</button></form>}
                </div>
              )}
            </header>
            {conv.summary && <p className="mx-5 mt-4 rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn"><strong>Resumo para a equipe:</strong> {conv.summary}</p>}
            <ol className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
              {((msgs ?? []) as Msg[]).map((m) =>
                m.author === "sistema" ? (
                  <li key={m.id} className="self-center rounded-full bg-line px-3 py-1 text-xs text-muted">{m.body}</li>
                ) : (
                  <li key={m.id} className={`flex max-w-[80%] flex-col gap-1 ${m.direction === "in" ? "self-start" : "self-end items-end"}`}>
                    <span className={`whitespace-pre-wrap rounded-2xl px-4 py-2 text-sm ${m.direction === "in" ? "rounded-bl-sm border border-line bg-ground" : m.author === "equipe" ? "rounded-br-sm bg-side text-white" : "rounded-br-sm bg-accent text-white"}`}>{m.body}</span>
                    <span className="text-xs text-muted">{m.author === "ia" ? "Naya (IA)" : m.author === "equipe" ? "Equipe" : ""} {formatTime(m.created_at)}</span>
                  </li>
                ),
              )}
            </ol>
            {canReply && conv.status !== "encerrada" && (
              <form action={replyAsStaff.bind(null, slug, conv.id)} className="flex flex-col gap-2 border-t border-line p-4 sm:flex-row">
                <textarea name="body" rows={2} required placeholder={conv.status === "humano" ? "Escreva sua resposta" : "Responder assume a conversa (a IA para de responder)"} className={inputClass} />
                <button className={buttonClass}>Enviar</button>
              </form>
            )}
            {client.demo && <p className="px-4 pb-4 text-xs text-muted">Na empresa de exemplo, a resposta fica só no painel. Com os canais conectados, ela vai direto para o cliente.</p>}
          </section>
        ) : (
          <div className="hidden place-items-center rounded-2xl border border-dashed border-line p-10 text-center text-muted lg:grid">Escolha uma conversa.</div>
        )}
      </div>
    </>
  );
}
