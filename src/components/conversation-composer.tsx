"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AudioRecorder } from "@/components/audio-recorder";
import { ChatIcon, GlobeIcon, ImageIcon, LockIcon } from "@/components/ui";

// Idiomas para a equipe responder com tradução automática (códigos do Microsoft Translator).
const SEND_LANGS: [string, string][] = [
  ["en", "inglês"], ["es", "espanhol"], ["fr", "francês"], ["it", "italiano"], ["de", "alemão"], ["ru", "russo"],
  ["zh-Hans", "chinês simplificado"], ["zh-Hant", "chinês tradicional"], ["ja", "japonês"], ["ko", "coreano"], ["ar", "árabe"], ["hi", "hindi"],
];

export type QuickReply = { shortcut: string; title: string; body: string; image_url?: string | null };

// Caixa de resposta da equipe: "Responder" (vai para o cliente, com assinatura) ou "Nota interna" (só a equipe vê).
// Digite "/" para usar uma resposta rápida; {primeiro_nome}, {nome}, {atendente} e {empresa} são preenchidos sozinhos.
export function ConversationComposer({ reply, note, audio, clientId, conversationId, quick, vars, humanMode, translateTo, initialText, npsRef, suggest }: {
  reply: (form: FormData) => void; note: (form: FormData) => void; quick: QuickReply[];
  audio: (path: string, seconds: number) => Promise<{ ok: boolean; error?: string }>; clientId: string; conversationId: string;
  vars: Record<string, string>; humanMode: boolean;
  // Tradução automática ligada: a equipe escreve em português e escolhe o idioma em que o cliente recebe.
  translateTo?: { default: string | null; defaultName: string | null } | null;
  // Vindo de uma avaliação (botão "WhatsApp" em Satisfação): texto já no campo e a referência para registrar o retorno ao enviar.
  initialText?: string; npsRef?: string;
  // F77: "Sugerir resposta": a IA escreve um rascunho no campo; nada é enviado sem o atendente.
  suggest?: () => Promise<{ ok: true; text: string } | { ok: false; error: string }>;
}) {
  const [lang, setLang] = useState(translateTo?.default ?? "");
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setText] = useState(initialText ?? "");
  const [pick, setPick] = useState(0);
  const [image, setImage] = useState<string | null>(null); // imagem da resposta rápida, vai junto com o texto
  const area = useRef<HTMLTextAreaElement>(null);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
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

  const askDraft = async () => {
    if (!suggest || drafting) return;
    if (text.trim() && !window.confirm("Trocar o que já está escrito pela sugestão da IA?")) return;
    setDrafting(true); setDraftError(null);
    try {
      const res = await suggest();
      if (res.ok) { setMode("reply"); setText(res.text); area.current?.focus(); } else setDraftError(res.error);
    } catch {
      setDraftError("A IA não conseguiu sugerir agora. Tente de novo em instantes ou escreva a resposta.");
    } finally { setDrafting(false); }
  };
  const insertSlash = () => { setText((t) => (t && !t.endsWith(" ") ? `${t} /` : `${t}/`)); area.current?.focus(); };
  // Cresce com o texto (como no WhatsApp), até um limite, depois rola por dentro.
  // Sem isso, o navegador arredonda a altura para cima e deixa uma barra de rolagem à toa mesmo cabendo tudo.
  const grow = (el: HTMLTextAreaElement) => {
    // Vazia: uma linha (rows=1). O scrollHeight de um campo vazio conta o texto de exemplo quebrado em linhas, e se a
    // largura ainda não estava definida na hora de montar, a caixa travava na altura máxima.
    if (!el.value) { el.style.height = "auto"; el.style.overflowY = "hidden"; return; }
    el.style.height = "auto";
    const capped = el.scrollHeight > 140;
    el.style.height = `${capped ? 140 : el.scrollHeight}px`;
    el.style.overflowY = capped ? "auto" : "hidden";
  };
  // Recalcula a altura sempre que o texto muda, mesmo quando não veio de digitar (resposta rápida, limpar após enviar).
  useEffect(() => { if (area.current) grow(area.current); }, [text]);
  // A largura muda (painel abre, janela redimensiona): recalcula a altura para o texto que já está escrito.
  useEffect(() => {
    const el = area.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; grow(el); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <form ref={formRef} action={(f) => { (isNote ? note : reply)(f); setText(""); setImage(null); if (area.current) area.current.style.height = "auto"; }}
      className={`flex flex-col gap-1.5 border-t px-3 py-2 ${isNote ? "border-warn/40 bg-warn-soft/40" : "border-line bg-[#f0f2f5]"}`}>
      {npsRef && <input type="hidden" name="nps_ref" value={npsRef} />}
      {!isNote && image && (
        <div className="flex items-center gap-3 rounded-lg border border-line bg-white p-2">
          <input type="hidden" name="image_url" value={image} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image} alt="Imagem que vai junto" className="size-14 rounded-md object-cover" />
          <span className="flex-1 text-xs text-muted">Esta imagem vai junto com a mensagem.</span>
          <button type="button" onClick={() => setImage(null)} className="text-xs text-muted hover:text-bad">Tirar imagem</button>
        </div>
      )}
      {!isNote && translateTo && (
        <label className={`flex items-center gap-1.5 self-start text-xs text-muted ${lang ? "font-medium text-[#008069]" : ""}`}>
          <GlobeIcon />
          <select name="translate_to" value={lang} onChange={(e) => setLang(e.target.value)} className="rounded-md border border-line bg-white px-1.5 py-0.5 text-xs text-ink">
            <option value="">português (sem tradução)</option>
            {translateTo.default && !SEND_LANGS.some(([c]) => c === translateTo.default) && <option value={translateTo.default}>{translateTo.defaultName}</option>}
            {SEND_LANGS.map(([c, n]) => <option key={c} value={c}>{n}{c === translateTo.default ? " (idioma da conversa)" : ""}</option>)}
          </select>
        </label>
      )}
      {drafting && <p className="px-2 text-xs text-muted">A IA está escrevendo uma sugestão…</p>}
      {draftError && !drafting && (
        <p className="flex items-center gap-2 px-2 text-xs text-bad">{draftError} <button type="button" onClick={() => setDraftError(null)} className="text-muted hover:text-ink">Fechar</button></p>
      )}
      {/* Uma linha só, como a barra do WhatsApp: modo à esquerda, campo no meio (cresce com o texto), áudio à direita. Enter envia. */}
      <div className="flex items-end gap-1.5">
        <div className="flex shrink-0 items-center gap-1 pb-1">
          <button type="button" onClick={() => setMode("reply")} title="Mensagem para o cliente" aria-pressed={!isNote} className={`flex size-9 items-center justify-center rounded-full ${!isNote ? "bg-[#d9fdd3] text-[#008069]" : "text-muted hover:bg-ground hover:text-ink"}`}><ChatIcon size={17} /></button>
          <button type="button" onClick={() => setMode("note")} title="Nota interna (o cliente não vê)" aria-pressed={isNote} className={`flex size-9 items-center justify-center rounded-full ${isNote ? "bg-warn-soft text-warn" : "text-muted hover:bg-ground hover:text-ink"}`}><LockIcon /></button>
          {suggest && !isNote && (
            <button type="button" onClick={askDraft} disabled={drafting} title="Sugerir resposta (a IA escreve um rascunho; você revisa antes de enviar)" aria-label="Sugerir resposta"
              className={`flex size-9 items-center justify-center rounded-full text-muted hover:bg-ground hover:text-ink disabled:opacity-60 ${drafting ? "animate-pulse text-accent" : ""}`}><SparkIcon /></button>
          )}
          <button type="button" onClick={insertSlash} title="Respostas rápidas (digite /)" className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-ground hover:text-ink"><BoltIcon /></button>
        </div>
        <div className="relative min-w-0 flex-1">
          {matches.length > 0 && (
            <ul className="absolute bottom-full left-0 z-10 mb-1 w-full max-w-md overflow-hidden rounded-xl border border-line bg-white shadow-lg" role="listbox">
              {matches.map((r, i) => (
                <li key={r.shortcut}>
                  <button type="button" onMouseDown={(e) => { e.preventDefault(); use(r); }} className={`flex w-full flex-col px-3 py-2 text-left text-sm ${i === pick ? "bg-accent-soft" : "hover:bg-ground"}`}>
                    <span><b>/{r.shortcut}</b> <span className="text-muted">{r.title}</span></span>
                    <span className="flex items-center gap-1 truncate text-xs text-muted">{r.image_url && <ImageIcon />}{fill(r.body)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <textarea ref={area} name="body" rows={1} required value={text}
            onChange={(e) => { setText(e.target.value); setPick(0); }}
            onKeyDown={(e) => {
              if (matches.length) {
                if (e.key === "ArrowDown") { e.preventDefault(); setPick((p) => (p + 1) % matches.length); return; }
                if (e.key === "ArrowUp") { e.preventDefault(); setPick((p) => (p - 1 + matches.length) % matches.length); return; }
                if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); use(matches[pick]); return; }
              }
              // Enter envia (como no WhatsApp); Shift+Enter quebra a linha.
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); formRef.current?.requestSubmit(); }
            }}
            placeholder={isNote ? "Recado para a equipe (o cliente não vê)…" : humanMode ? "Escreva sua resposta…" : "Responder assume a conversa e pausa a IA."}
            className="w-full resize-none rounded-3xl border border-line bg-white px-4 py-2 text-sm leading-snug text-ink outline-none placeholder:text-muted" />
        </div>
        <div className="flex shrink-0 items-center gap-1 pb-0.5">
          {!isNote && <AudioRecorder clientId={clientId} conversationId={conversationId} onSend={audio} />}
          {isNote && <button className="rounded-full bg-warn px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50">Salvar nota</button>}
        </div>
      </div>
    </form>
  );
}

// Ícone em traço, no mesmo estilo dos outros do painel (nada de emoji).
function BoltIcon() {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M11 2 4 11.5h4.2L8.6 18l7.4-10.5h-4.4L11 2Z" /></svg>;
}

// Rascunho pela IA (F77): estrelinha em traço, no mesmo estilo dos outros ícones.
function SparkIcon() {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden><path d="M10 2.5 11.6 8.4 17.5 10l-5.9 1.6L10 17.5l-1.6-5.9L2.5 10l5.9-1.6L10 2.5Z" /></svg>;
}
