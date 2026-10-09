"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { markConversationUnread } from "@/app/c/[slug]/actions";

// Alterna "não lida" de uma conversa. `goTo`: para onde ir depois de marcar (a conversa aberta volta para a lista, senão abrir de novo limparia a marca).
// Em caso de erro mostra a mensagem; nunca finge que deu certo.
export function UnreadButton({ slug, id, unread, goTo, variant }: { slug: string; id: string; unread: boolean; goTo?: string; variant: "row" | "header" }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const label = unread ? "Marcar como lida" : "Marcar como não lida";
  const click = () => start(async () => {
    setError(null);
    const r = await markConversationUnread(slug, id, !unread);
    if (!r.ok) { setError(r.error); return; }
    if (goTo && !unread) router.push(goTo);
  });
  if (variant === "header") {
    return (
      <span className="flex flex-col items-end">
        <button type="button" onClick={click} disabled={pending} title={label} aria-label={label} className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs hover:bg-ground disabled:opacity-50">Não lida</button>
        {error && <span role="alert" className="text-xs text-bad">{error}</span>}
      </span>
    );
  }
  return (
    <button type="button" onClick={click} disabled={pending} title={error ?? label} aria-label={error ?? label}
      className={`absolute right-2 top-2 hidden rounded-md border bg-surface px-1.5 py-0.5 text-[11px] shadow-sm group-hover:block group-focus-within:block focus:block ${error ? "border-bad text-bad" : "border-line text-muted hover:text-ink"}`}>
      {error ? "Erro" : unread ? "Lida" : "Não lida"}
    </button>
  );
}
