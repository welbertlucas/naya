"use client";

import Link from "next/link";
import { useState } from "react";

// "Chat da equipe" no painel de canais de Conversas: começa fechado; ao clicar, abre os grupos (os mesmos da tela do Chat da equipe).
export function TeamChatMenu({ slug, rooms, unread, unreadByRoom }: {
  slug: string; rooms: { id: string; name: string }[]; unread: number; unreadByRoom: Record<string, number>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-0.5">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex items-center justify-between gap-2 whitespace-nowrap rounded-lg bg-accent-soft px-2 py-1.5 text-left text-[13px] font-medium text-accent-ink">
        <span className="flex items-center gap-2">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0"><circle cx="7" cy="6.5" r="2.5" /><circle cx="14" cy="7.5" r="2" /><path d="M2.5 17c0-2.76 2-5 4.5-5s4.5 2.24 4.5 5M12.5 12.7c1.9.3 3.3 2.1 3.3 4.3" /></svg>
          Chat da equipe
        </span>
        <span className="flex items-center gap-1.5">
          {!open && unread > 0 && <span className="rounded-full bg-accent px-1.5 text-xs font-semibold text-white">{unread}</span>}
          <svg width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`transition-transform ${open ? "rotate-90" : ""}`}><path d="m7.5 4.5 5.5 5.5-5.5 5.5" /></svg>
        </span>
      </button>
      {open && rooms.map((r) => (
        <Link key={r.id} href={`/c/${slug}/equipe?g=${r.id}`} className="ml-4 flex items-center justify-between gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] text-muted hover:bg-ground hover:text-ink">
          <span className="truncate"># {r.name}</span>
          {unreadByRoom[r.id] ? <span className="rounded-full bg-accent px-1.5 text-xs font-semibold text-white">{unreadByRoom[r.id]}</span> : null}
        </Link>
      ))}
    </div>
  );
}
