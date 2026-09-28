"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Msg = { id: number | string; mine: boolean; author: string; body: string; menu: number; at: string; local?: boolean };

// Chat do site para o visitante: um código aleatório no navegador identifica a conversa (sem login).
// Busca as respostas a cada 3 segundos (15 com a aba escondida).
function visitorId(channelId: string) {
  const key = `naya_v_${channelId}`;
  try {
    const saved = localStorage.getItem(key);
    if (saved) return saved;
    const id = crypto.randomUUID();
    localStorage.setItem(key, id);
    return id;
  } catch {
    return crypto.randomUUID(); // navegador sem armazenamento: vale só nesta visita
  }
}

export function ChatWindow({ channelId, company, assistant, color, title }: { channelId: string; company: string; assistant: string; color: string; title: string | null }) {
  const visitor = useRef(""); // código do visitante (lido do navegador ao abrir)
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  const last = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const api = `/api/chat/${channelId}`;

  const load = useCallback(async (v: string) => {
    try {
      const res = await fetch(`${api}?v=${v}${last.current ? `&after=${encodeURIComponent(last.current)}` : ""}`, { cache: "no-store" });
      const data = (await res.json()) as { messages: Msg[] };
      if (!data.messages?.length) return;
      last.current = data.messages[data.messages.length - 1].at;
      setMsgs((m) => [...m.filter((x) => !x.local), ...data.messages.filter((n) => !m.some((x) => x.id === n.id))]);
      if (data.messages.some((n) => !n.mine)) setWaiting(false);
    } catch { /* sem internet agora */ }
  }, [api]);

  useEffect(() => {
    const v = visitorId(channelId);
    visitor.current = v;
    void load(v);
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => { void load(v); timer = setTimeout(tick, document.visibilityState === "visible" ? 3000 : 15000); };
    timer = setTimeout(tick, 3000);
    return () => clearTimeout(timer);
  }, [channelId, load]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs, waiting]);
  useEffect(() => { if (!waiting) return; const t = setTimeout(() => setWaiting(false), 40000); return () => clearTimeout(t); }, [waiting]);

  async function send(value: string) {
    const body = value.trim();
    if (!body || !visitor.current) return;
    const id = crypto.randomUUID();
    setMsgs((m) => [...m, { id, mine: true, author: "contato", body, menu: 0, at: new Date().toISOString(), local: true }]);
    setText("");
    setWaiting(true);
    await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ visitor: visitor.current, text: body, id }) }).catch(() => setWaiting(false));
  }

  const menu = [...msgs].reverse().find((m) => !m.mine)?.menu ?? 0;
  const lastIsNaya = msgs.length > 0 && !msgs[msgs.length - 1].mine;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 px-4 py-3 text-white" style={{ background: color }}>
        <span className="grid size-9 place-items-center rounded-full bg-white/20 text-lg" aria-hidden>💬</span>
        <span className="min-w-0">
          <b className="block truncate">{title || company}</b>
          <span className="text-xs opacity-90">{assistant} · atendimento online</span>
        </span>
      </header>
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto bg-ground p-3">
        {!msgs.length && <p className="m-auto max-w-xs text-center text-sm text-muted">Oi! Escreva sua pergunta que a {assistant} responde na hora. 🙂</p>}
        {msgs.map((m) => (
          <p key={m.id} className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm shadow-sm ${m.mine ? "self-end rounded-br-sm text-white" : "self-start rounded-bl-sm bg-surface text-ink"}`} style={m.mine ? { background: color } : undefined}>
            {m.body}
          </p>
        ))}
        {waiting && <span className="self-start rounded-2xl bg-surface px-3 py-2 text-sm text-muted shadow-sm">digitando…</span>}
        {lastIsNaya && menu > 0 && !waiting && (
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: menu }, (_, i) => (
              <button key={i} type="button" onClick={() => send(String(i + 1))} className="rounded-full border bg-surface px-3 py-1 text-sm" style={{ borderColor: color, color }}>{i + 1}</button>
            ))}
          </div>
        )}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void send(text); }} className="flex gap-2 border-t border-line bg-surface p-2">
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Escreva sua mensagem…" aria-label="Mensagem"
          className="min-w-0 flex-1 rounded-full border border-line bg-ground px-4 py-2 text-sm text-ink" />
        <button disabled={!text.trim()} className="rounded-full px-4 text-sm font-medium text-white disabled:opacity-50" style={{ background: color }}>Enviar</button>
      </form>
    </div>
  );
}
