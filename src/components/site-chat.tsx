"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

type Msg = { id: number | string; mine: boolean; author: string; body: string; menu: number; at: string; local?: boolean };

const noop = () => () => {};
function readFlag(key: string) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}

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

export function ChatWindow({ channelId, company, assistant, color, title, prechat = false }: { channelId: string; company: string; assistant: string; color: string; title: string | null; prechat?: boolean }) {
  // Formulário antes do chat: fica "cadastrado" neste navegador depois de enviar (o servidor confere de novo).
  const leadKey = `naya_lead_${channelId}`;
  const saved = useSyncExternalStore(noop, () => readFlag(leadKey), () => true); // no servidor: ainda não sabe, não pisca o formulário
  const [lead, setLead] = useState<"ok" | "pedir" | null>(null);
  // "pedir" vale mesmo sem a opção na página: a página pode estar desatualizada, e quem manda é o servidor (403).
  const needsLead = lead === "pedir" || (prechat && lead === null && !saved);
  const setNeedsLead = (v: boolean) => setLead(v ? "pedir" : "ok");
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
    const res = await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ visitor: visitor.current, text: body, id }) }).catch(() => null);
    if (!res) setWaiting(false);
    else if (res.status === 403) { // o servidor não achou o cadastro: mostra o formulário de novo
      setWaiting(false);
      setMsgs((m) => m.filter((x) => x.id !== id));
      setText(body);
      try { localStorage.removeItem(leadKey); } catch { /* sem armazenamento */ }
      setNeedsLead(true);
    }
  }

  if (needsLead) {
    return <LeadForm api={api} visitor={() => visitor.current} company={title || company} assistant={assistant} color={color}
      onDone={() => { try { localStorage.setItem(leadKey, "1"); } catch { /* sem armazenamento */ } setNeedsLead(false); }} />;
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

function LeadForm({ api, visitor, company, assistant, color, onDone }: { api: string; visitor: () => string; company: string; assistant: string; color: string; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const field = "w-full rounded-lg border border-line bg-ground px-3 py-2 text-sm text-ink";
  async function submit(form: FormData) {
    setSending(true);
    setError(null);
    const res = await fetch(`${api}/lead`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ visitor: visitor(), name: form.get("name"), phone: form.get("phone"), email: form.get("email"), consent: form.get("consent") === "on" }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    setSending(false);
    if (data?.ok) onDone();
    else setError(data?.error ?? "Sem conexão agora. Tente de novo.");
  }
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 px-4 py-3 text-white" style={{ background: color }}>
        <span className="grid size-9 place-items-center rounded-full bg-white/20 text-lg" aria-hidden>💬</span>
        <span className="min-w-0"><b className="block truncate">{company}</b><span className="text-xs opacity-90">{assistant} · atendimento online</span></span>
      </header>
      <form action={submit} className="flex flex-1 flex-col gap-3 overflow-y-auto bg-surface p-4">
        <p className="text-sm text-ink">Antes de começar, deixe seus dados para a equipe poder te retornar:</p>
        <label className="flex flex-col gap-1 text-sm">Nome<input name="name" required maxLength={80} autoComplete="name" className={field} /></label>
        <label className="flex flex-col gap-1 text-sm">WhatsApp<input name="phone" required inputMode="tel" autoComplete="tel" placeholder="(11) 98765-4321" className={field} /></label>
        <label className="flex flex-col gap-1 text-sm">E-mail<input name="email" required type="email" autoComplete="email" className={field} /></label>
        <label className="flex items-start gap-2 text-xs text-muted">
          <input name="consent" type="checkbox" required className="mt-0.5" />
          <span>Aceito que {company} fale comigo por WhatsApp e e-mail sobre o meu atendimento. Posso pedir para parar a qualquer momento. <a href="/privacidade" target="_blank" rel="noreferrer" className="underline">Privacidade</a></span>
        </label>
        {error && <p className="text-sm text-bad">{error}</p>}
        <button disabled={sending} className="mt-auto rounded-full px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60" style={{ background: color }}>{sending ? "Enviando…" : "Começar conversa"}</button>
      </form>
    </div>
  );
}
