"use client";

import { useMemo, useRef, useState } from "react";
import { AudioRecorder } from "@/components/audio-recorder";

// Idiomas para a equipe responder com tradução automática (códigos do Microsoft Translator).
const SEND_LANGS: [string, string][] = [
  ["en", "inglês"], ["es", "espanhol"], ["fr", "francês"], ["it", "italiano"], ["de", "alemão"], ["ru", "russo"],
  ["zh-Hans", "chinês simplificado"], ["zh-Hant", "chinês tradicional"], ["ja", "japonês"], ["ko", "coreano"], ["ar", "árabe"], ["hi", "hindi"],
];

export type QuickReply = { shortcut: string; title: string; body: string; image_url?: string | null };

// Caixa de resposta da equipe: "Responder" (vai para o cliente, com assinatura) ou "Nota interna" (só a equipe vê).
// Digite "/" para usar uma resposta rápida; {primeiro_nome}, {nome}, {atendente} e {empresa} são preenchidos sozinhos.
export function ConversationComposer({ reply, note, audio, clientId, conversationId, quick, vars, signature, humanMode, manageHref, translateTo }: {
  reply: (form: FormData) => void; note: (form: FormData) => void; quick: QuickReply[];
  audio: (path: string, seconds: number) => Promise<{ ok: boolean; error?: string }>; clientId: string; conversationId: string;
  vars: Record<string, string>; signature: string; humanMode: boolean; manageHref: string | null;
  // Tradução automática ligada: a equipe escreve em português e escolhe o idioma em que o cliente recebe.
  translateTo?: { default: string | null; defaultName: string | null } | null;
}) {
  const [lang, setLang] = useState(translateTo?.default ?? "");
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setText] = useState("");
  const [sign, setSign] = useState(true);
  const [pick, setPick] = useState(0);
  const [image, setImage] = useState<string | null>(null); // imagem da resposta rápida, vai junto com o texto
  const area = useRef<HTMLTextAreaElement>(null);
  const slash = text.match(/(?:^|\s)\/([a-z0-9_-]*)$/i);
  const matches = useMemo(() => {
    if (!slash) return [];
    const q = slash[1].toLowerCase();
    return quick.filter((r) => r.shortcut.startsWith(q) || r.title.toLowerCase().includes(q)).slice(0, 6);
  }, [slash, quick]);
  const fill = (body: string) => body.replace(/\{([a-z_]+)\}/g, (w, k: string) => vars[k] ?? w);
  const use = (r: QuickReply) => {
    setText((t) => t.replace(/(^|\s)\/[a-z0-9_-]*$/i, (_m, sp: string) => sp) + fill(r.body));
    if (r.image_url && mode === "reply") setImage(r.image_url);
    setPick(0);
    area.current?.focus();
  };
  const isNote = mode === "note";

  const insertSlash = () => { setText((t) => (t && !t.endsWith(" ") ? `${t} /` : `${t}/`)); area.current?.focus(); };

  return (
    <form action={(f) => { (isNote ? note : reply)(f); setText(""); setImage(null); }} className={`m-4 mt-0 flex flex-col gap-2.5 rounded-2xl border p-4 shadow-sm ${isNote ? "border-warn/40 bg-warn-soft/40" : "border-line bg-surface"}`}>
      <div className="flex items-center gap-5 border-b border-line pb-2.5 text-sm">
        {(["reply", "note"] as const).map((m) => (
          <button key={m} type="button" onClick={() => setMode(m)} className={`-mb-[11px] border-b-2 pb-2.5 font-medium ${mode === m ? (m === "note" ? "border-warn text-warn" : "border-accent text-accent") : "border-transparent text-muted hover:text-ink"}`}>
            {m === "reply" ? "Mensagem" : "🔒 Anotações internas"}
          </button>
        ))}
      </div>
      <div className="relative">
        {matches.length > 0 && (
          <ul className="absolute bottom-full left-0 z-10 mb-1 w-full max-w-md overflow-hidden rounded-xl border border-line bg-surface shadow-lg" role="listbox">
            {matches.map((r, i) => (
              <li key={r.shortcut}>
                <button type="button" onMouseDown={(e) => { e.preventDefault(); use(r); }} className={`flex w-full flex-col px-3 py-2 text-left text-sm ${i === pick ? "bg-accent-soft" : "hover:bg-ground"}`}>
                  <span><b>/{r.shortcut}</b> <span className="text-muted">{r.title}</span></span>
                  <span className="truncate text-xs text-muted">{r.image_url ? "🖼️ " : ""}{fill(r.body)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <textarea ref={area} name="body" rows={3} required value={text} onChange={(e) => { setText(e.target.value); setPick(0); }}
          onKeyDown={(e) => {
            if (!matches.length) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setPick((p) => (p + 1) % matches.length); }
            if (e.key === "ArrowUp") { e.preventDefault(); setPick((p) => (p - 1 + matches.length) % matches.length); }
            if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); use(matches[pick]); }
          }}
          placeholder={isNote ? "Recado para a equipe (o cliente não vê)…" : humanMode ? "Escreva sua resposta. Digite / para respostas rápidas." : "Responder assume a conversa (a IA para de responder). Digite / para respostas rápidas."}
          className="w-full resize-none border-0 bg-transparent px-1 py-2 text-base leading-relaxed text-ink outline-none placeholder:text-muted" />
      </div>
      {!isNote && image && (
        <div className="flex items-center gap-3 rounded-lg border border-line bg-ground p-2">
          <input type="hidden" name="image_url" value={image} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image} alt="Imagem que vai junto" className="size-14 rounded-md object-cover" />
          <span className="flex-1 text-xs text-muted">Esta imagem vai junto com a mensagem.</span>
          <button type="button" onClick={() => setImage(null)} className="text-xs text-muted hover:text-bad">Tirar imagem</button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={insertSlash} title="Respostas rápidas (digite /)" className="flex size-10 shrink-0 items-center justify-center rounded-full border border-line text-lg text-muted hover:border-accent hover:text-accent">⚡</button>
          {!isNote && <AudioRecorder clientId={clientId} conversationId={conversationId} onSend={audio} />}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
          {!isNote && translateTo && (
            <label className={`flex items-center gap-1.5 ${lang ? "font-medium text-accent-ink" : ""}`}>
              🌐 Enviar em
              <select name="translate_to" value={lang} onChange={(e) => setLang(e.target.value)} className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs text-ink">
                <option value="">português (sem tradução)</option>
                {translateTo.default && !SEND_LANGS.some(([c]) => c === translateTo.default) && <option value={translateTo.default}>{translateTo.defaultName}</option>}
                {SEND_LANGS.map(([c, n]) => <option key={c} value={c}>{n}{c === translateTo.default ? " (idioma da conversa)" : ""}</option>)}
              </select>
              {lang && <span className="text-muted">(escreva em português)</span>}
            </label>
          )}
          {!isNote && signature && (
            <label className="flex items-center gap-1.5"><input type="checkbox" name="sign" checked={sign} onChange={(e) => setSign(e.target.checked)} /> Assinar como <b className="text-ink">{signature}</b></label>
          )}
          {quick.length ? <span>{quick.length} resposta(s) rápida(s)</span> : manageHref ? <a href={manageHref} className="text-accent hover:underline">Criar respostas rápidas</a> : null}
          <button className={`rounded-full px-5 py-2 text-sm font-medium text-white disabled:opacity-50 ${isNote ? "bg-warn" : "bg-accent hover:bg-accent-ink"}`}>{isNote ? "Salvar nota" : "Enviar ➤"}</button>
        </div>
      </div>
    </form>
  );
}
