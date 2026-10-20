"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { askAssistant, type AssistantState, confirmAssistantAction } from "@/app/c/[slug]/assistant-actions";
import type { PendingAction } from "@/lib/assistant-ai";
import { MicIcon } from "@/components/ui";

// Ação preparada pela IA: só acontece quando a pessoa clica em Confirmar.
function PendingButtons({ slug, action }: { slug: string; action: PendingAction }) {
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, start] = useTransition();
  if (result) return <p className={`text-xs ${result.ok ? "text-ok" : "text-bad"}`}>{result.ok ? "✓ " : ""}{result.message}</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent bg-accent-soft px-2.5 py-2 text-xs">
      <span className="min-w-0 flex-1">{action.label}</span>
      <button type="button" disabled={busy} onClick={() => start(async () => setResult(await confirmAssistantAction(slug, action)))} className="rounded-md bg-accent px-2.5 py-1 font-medium text-white disabled:opacity-50">{busy ? "Confirmando…" : "Confirmar"}</button>
      <button type="button" disabled={busy} onClick={() => setResult({ ok: false, message: "Cancelado: nada foi alterado." })} className="rounded-md border border-line bg-surface px-2.5 py-1">Cancelar</button>
    </div>
  );
}

// Reconhecimento de voz do navegador (Chrome, Edge, Safari). Tipos mínimos, pois não fazem parte do TypeScript.
type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start: () => void; stop: () => void;
};
type RecognitionCtor = new () => Recognition;

// Escreve na caixa de texto sem guardar estado (o formulário lê o campo ao enviar).
function fill(el: HTMLInputElement | null, text: string) {
  if (el) el.value = text;
}

const EXAMPLES = [
  "Agenda de hoje",
  "Quem está livre amanhã às 14h?",
  "Quem está esperando resposta?",
  "Resumo da semana",
  "Agende a Carla terça às 15h com a Ana",
];

// "Peça para a Naya" (como o "Peça ao sistema" do Motriz): fica no topo de todas as telas. Ctrl+K (ou ⌘K) para abrir.
// `trailing` é uma vaga opcional ao lado do campo (hoje: a previsão do tempo na barra escura do celular). O painel de resultados continua com a
// largura da linha inteira, porque ele se posiciona pelo contêiner de fora e não pelo campo.
export function CommandBar({ slug, placeholder, trailing }: { slug: string; placeholder: string; trailing?: React.ReactNode }) {
  const [state, action, pending] = useActionState<AssistantState, FormData>(askAssistant, null);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<NonNullable<AssistantState>[]>([]);
  const [lastAt, setLastAt] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);

  // Fala vira texto na barra. A pessoa confere e aperta Enter (nada é executado sem confirmar).
  function toggleVoice() {
    if (listening) { recognition.current?.stop(); return; }
    const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    setOpen(true);
    if (!Ctor) { setVoiceNote("Este navegador não reconhece voz. Use o Chrome, o Edge ou o Safari, ou digite o pedido."); return; }
    const rec = new Ctor();
    rec.lang = "pt-BR";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => {
      const text = Array.from(e.results).map((r) => r[0].transcript).join(" ").trim();
      fill(input.current, text);
    };
    rec.onerror = (e) => setVoiceNote(e.error === "not-allowed" || e.error === "service-not-allowed" ? "Permita o uso do microfone no navegador para falar o pedido." : e.error === "no-speech" ? "Não ouvi nada. Toque no microfone e fale de novo." : "Não foi possível ouvir. Tente de novo ou digite.");
    rec.onend = () => {
      setListening(false);
      if (input.current?.value) { input.current.focus(); setVoiceNote("Confira o texto e aperte Enter para enviar."); }
    };
    recognition.current = rec;
    setVoiceNote("Ouvindo… fale o pedido.");
    setListening(true);
    rec.start();
  }
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);

  // Guarda as últimas respostas desta sessão (a mais nova primeiro).
  if (state && state.at !== lastAt) {
    setLastAt(state.at);
    setHistory((h) => [state, ...h].slice(0, 5));
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        // Há uma barra no celular e outra no computador: foca a que está visível.
        if (!input.current || input.current.offsetParent === null) return;
        e.preventDefault();
        input.current.focus();
        setOpen(true);
      }
      if (e.key === "Escape") setOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, []);

  return (
    <div className="relative flex w-full items-stretch gap-2">
      <div ref={box} className="min-w-0 flex-1">
        <form
          action={(fd) => {
            setVoiceNote(null);
            setOpen(true);
            action(fd);
            fill(input.current, "");
          }}
          className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 shadow-sm focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-soft"
        >
          <input type="hidden" name="slug" value={slug} />
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className="shrink-0 text-muted" aria-hidden>
            <circle cx="9" cy="9" r="5.5" />
            <path d="M13.5 13.5 17 17" />
          </svg>
          <label htmlFor={id} className="sr-only">Peça ou pergunte para a Naya</label>
          <input
            id={id}
            ref={input}
            name="command"
            autoComplete="off"
            placeholder={listening ? "Ouvindo…" : placeholder}
            onFocus={() => setOpen(true)}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-ink outline-none placeholder:text-muted"
          />
          <button
            type="button"
            onClick={toggleVoice}
            aria-pressed={listening}
            aria-label={listening ? "Parar de ouvir" : "Falar o pedido"}
            title={listening ? "Parar de ouvir" : "Falar o pedido"}
            className={`grid size-8 shrink-0 place-items-center rounded-lg ${listening ? "animate-pulse bg-bad-soft text-bad" : "text-muted hover:bg-ground hover:text-ink"}`}
          >
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
              <rect x="7" y="2.5" width="6" height="10" rx="3" />
              <path d="M4 9.5a6 6 0 0 0 12 0M10 15.5V18" />
            </svg>
          </button>
          {pending ? (
            <span className="text-xs text-muted" role="status">Executando…</span>
          ) : (
            <kbd className="hidden shrink-0 rounded border border-line px-1.5 font-sans text-[11px] text-muted lg:inline">⌘K</kbd>
          )}
        </form>

        {open && (
          <div className="absolute inset-x-0 top-full z-40 mt-2 max-h-[70vh] overflow-y-auto rounded-xl border border-line bg-surface p-3 shadow-xl">
            {voiceNote && <p className={`mb-2 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm ${listening ? "bg-bad-soft text-bad" : "bg-accent-soft text-accent-ink"}`} role="status"><MicIcon size={13} /> {voiceNote}</p>}
            {history.length === 0 && !pending && (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-muted">
                  Peça como falaria com um colega: agendar, desmarcar, ver agenda e quem está livre, resumo, quem espera resposta, aniversariantes, faltas, abrir um menu ou gerar relatório.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {EXAMPLES.map((e) => (
                    <form key={e} action={(fd) => { action(fd); }}>
                      <input type="hidden" name="slug" value={slug} />
                      <button name="command" value={e} className="rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:bg-ground">{e}</button>
                    </form>
                  ))}
                </div>
              </div>
            )}
            {pending && <p className="animate-pulse px-1 py-2 text-sm text-muted">Consultando o sistema…</p>}
            <ol className="flex flex-col gap-3">
              {history.map((h) => (
                <li key={h.at} className="flex flex-col gap-1.5 border-b border-line pb-3 last:border-0 last:pb-0">
                  <span className="self-end rounded-xl rounded-br-sm bg-accent-soft px-3 py-1.5 text-sm">{h.command}</span>
                  <div className="rounded-xl rounded-bl-sm bg-ground px-3 py-2 text-sm">
                    <span className="mb-0.5 block text-xs font-semibold text-muted">{h.by ? `Naya · IA (${h.by})` : "Naya · dados do sistema"}</span>
                    <p className="whitespace-pre-wrap">{h.answer}</p>
                    {h.link && <Link href={h.link.href} onClick={() => setOpen(false)} className="mt-1 inline-block font-medium text-accent underline">{h.link.label}</Link>}
                    {h.pending && h.pending.length > 0 && <div className="mt-2 flex flex-col gap-1.5">{h.pending.map((a, i) => <PendingButtons key={i} slug={slug} action={a} />)}</div>}
                    {h.actions.length > 0 && (
                      <ul className="mt-2 flex flex-col gap-0.5 border-t border-line pt-2 text-xs text-ok">
                        {h.actions.map((a, i) => <li key={i}>✓ {a}</li>)}
                      </ul>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
      {trailing}
    </div>
  );
}
