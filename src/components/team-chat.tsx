"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { deleteTeamMessage, markRead, sendTeamMessage, type TeamMessage } from "@/app/c/[slug]/equipe/actions";
import { buttonClass } from "@/components/ui";
import { createClient } from "@/lib/supabase/browser";

const TZ = "America/Sao_Paulo";
const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", timeZone: TZ });
const time = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const initials = (n: string | null) => (n ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

// Conversa de um grupo: mensagens novas chegam na hora (tempo real do Supabase, com as mesmas regras de acesso).
export function TeamChat({ slug, roomId, me, initial, canModerate }: { slug: string; roomId: string; me: string; initial: TeamMessage[]; canModerate: boolean }) {
  const router = useRouter();
  // Mensagens do servidor + as que chegaram em tempo real ou foram enviadas daqui (sem repetir), menos as apagadas.
  const [extra, setExtra] = useState<TeamMessage[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const msgs = useMemo(() => {
    const byId = new Map([...initial, ...extra].map((m) => [m.id, m]));
    return [...byId.values()].filter((m) => !removed.includes(m.id)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  }, [initial, extra, removed]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs]);
  useEffect(() => {
    markRead(slug, roomId).then(() => router.refresh());
    const supabase = createClient();
    const channel = supabase.channel(`equipe-${roomId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "team_messages", filter: `room_id=eq.${roomId}` }, (payload) => {
        const m = payload.new as TeamMessage;
        setExtra((list) => [...list, m]);
        if (document.visibilityState === "visible") markRead(slug, roomId);
      })
      .subscribe();
    // Plano B: se o tempo real cair, confere a cada 20 segundos.
    const timer = setInterval(() => router.refresh(), 20000);
    return () => { supabase.removeChannel(channel); clearInterval(timer); };
  }, [slug, roomId, router]);

  function send() {
    const body = text.trim();
    if (!body || pending) return;
    setError("");
    start(async () => {
      const r = await sendTeamMessage(slug, roomId, body);
      if (!r.ok) return setError(r.error);
      setText("");
      setExtra((list) => [...list, r.message]);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-[55vh] min-h-[320px] flex-col gap-2 overflow-y-auto rounded-xl bg-ground p-3">
        {!msgs.length && <p className="m-auto text-sm text-muted">Nenhuma mensagem ainda. Dê um oi para a equipe! 👋</p>}
        {msgs.map((m, i) => {
          const mine = m.user_id === me;
          const d = day(m.created_at);
          const sep = i === 0 || day(msgs[i - 1].created_at) !== d ? d : null;
          return (
            <div key={m.id} className="flex flex-col gap-2">
              {sep && <span className="self-center rounded-full bg-surface px-3 py-0.5 text-[11px] text-muted">{sep}</span>}
              <div className={`group flex max-w-[80%] gap-2 ${mine ? "flex-row-reverse self-end" : "self-start"}`}>
                {!mine && <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent-ink">{initials(m.author_name)}</span>}
                <div className={`flex flex-col rounded-xl px-3 py-2 text-sm shadow-sm ${mine ? "rounded-br-sm bg-accent text-white" : "rounded-bl-sm bg-surface"}`}>
                  {!mine && <span className="text-xs font-semibold text-accent">{m.author_name ?? "Equipe"}</span>}
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <span className={`self-end text-[10px] ${mine ? "text-white/70" : "text-muted"}`}>{time(m.created_at)}</span>
                </div>
                {(mine || canModerate) && (
                  <button type="button" title={mine ? "Apagar" : "Apagar (permissão de equipe)"} onClick={() => { deleteTeamMessage(slug, m.id); setRemoved((l) => [...l, m.id]); }}
                    className="self-center text-xs text-muted opacity-0 hover:text-bad group-hover:opacity-100">✕</button>
                )}
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={4000} placeholder="Escreva para o grupo… (Enter envia, Shift+Enter pula linha)"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          className="min-w-0 flex-1 resize-none rounded-lg border border-line bg-surface px-3 py-2 text-sm" />
        <button disabled={pending || !text.trim()} className={buttonClass}>{pending ? "Enviando…" : "Enviar"}</button>
      </form>
      {error && <p className="text-sm text-bad" role="alert">{error}</p>}
    </div>
  );
}
