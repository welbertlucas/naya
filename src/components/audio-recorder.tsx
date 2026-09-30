"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const MAX_SECONDS = 300;

// Gravar áudio na conversa: grava, ouve antes de enviar e só então manda (ou descarta).
// O arquivo vai direto para a pasta privada da empresa; o servidor registra a mensagem.
export function AudioRecorder({ clientId, conversationId, onSend }: {
  clientId: string; conversationId: string; onSend: (path: string, seconds: number) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [state, setState] = useState<"idle" | "recording" | "review" | "sending">("idle");
  const [seconds, setSeconds] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); if (url) URL.revokeObjectURL(url); }, [url]);

  async function start() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const b = new Blob(chunks, { type: r.mimeType || "audio/webm" });
        setBlob(b);
        setUrl(URL.createObjectURL(b));
        setState("review");
      };
      rec.current = r;
      r.start();
      setSeconds(0);
      setState("recording");
      timer.current = setInterval(() => setSeconds((s) => {
        if (s + 1 >= MAX_SECONDS) stop();
        return s + 1;
      }), 1000);
    } catch {
      setError("Não consegui usar o microfone. Libere o acesso no navegador (ícone de cadeado ao lado do endereço).");
    }
  }
  function stop() {
    if (timer.current) clearInterval(timer.current);
    if (rec.current?.state === "recording") rec.current.stop();
  }
  function discard() {
    if (url) URL.revokeObjectURL(url);
    setBlob(null); setUrl(null); setSeconds(0); setState("idle");
  }
  async function send() {
    if (!blob) return;
    setState("sending");
    const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
    const path = `${clientId}/${conversationId}/${crypto.randomUUID()}.${ext}`;
    const { error: up } = await createClient().storage.from("conversas").upload(path, blob, { contentType: blob.type.split(";")[0] });
    if (up) { setError("Não foi possível enviar o áudio."); setState("review"); return; }
    const r = await onSend(path, seconds);
    if (!r.ok) { setError(r.error ?? "Não foi possível enviar o áudio."); setState("review"); return; }
    discard();
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {/* Mesmo ícone de microfone da barra "Peça para a Naya". */}
      {state === "idle" && (
        <button type="button" onClick={start} className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-ground hover:text-ink" title="Gravar áudio">
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
            <rect x="7" y="2.5" width="6" height="10" rx="3" /><path d="M4 9.5a6 6 0 0 0 12 0M10 15.5V18" />
          </svg>
        </button>
      )}
      {state === "recording" && (
        <>
          <span className="flex items-center gap-2 rounded-full bg-bad-soft px-3 py-1.5 text-bad"><span className="size-2 animate-pulse rounded-full bg-bad" /> Gravando {fmt(seconds)}</span>
          <button type="button" onClick={stop} className="rounded-full bg-bad px-3 py-1.5 text-white">■ Parar</button>
        </>
      )}
      {(state === "review" || state === "sending") && url && (
        <>
          <audio src={url} controls className="h-9 max-w-[260px]" />
          <span className="text-xs text-muted">{fmt(seconds)} · ouça antes de enviar</span>
          <button type="button" onClick={send} disabled={state === "sending"} className="rounded-full bg-accent px-3 py-1.5 text-white disabled:opacity-50">{state === "sending" ? "Enviando…" : "Enviar áudio"}</button>
          <button type="button" onClick={discard} disabled={state === "sending"} className="rounded-full border border-line px-3 py-1.5 text-muted hover:text-bad">Descartar</button>
        </>
      )}
      {error && <span className="text-xs text-bad" role="alert">{error}</span>}
    </div>
  );
}
