"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { registerBrainDocument, type SimTurn, simulateAudio, simulateReply } from "@/app/c/[slug]/cerebro/actions";
import { toWav16k } from "@/lib/wav";
import { LANG_LABEL, LAYER_LABEL, MENU_OPTIONS, type MenuOption } from "@/lib/reply";
import { buttonClass } from "@/components/ui";
import { createClient } from "@/lib/supabase/browser";

// Envio de documentos para o Cérebro: vai direto para a pasta privada e o sistema extrai o texto.
export function BrainDocUpload({ slug, clientId }: { slug: string; clientId: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; message?: string; bad?: boolean }>({ busy: false });

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const supabase = createClient();
    for (const file of Array.from(files)) {
      if (file.size > 10 * 1024 * 1024) { setState({ busy: false, message: `${file.name}: máximo de 10 MB.`, bad: true }); continue; }
      setState({ busy: true, message: `Lendo ${file.name}…` });
      const safe = file.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "-").slice(-80);
      const path = `${clientId}/${crypto.randomUUID()}-${safe}`;
      const type = file.type || (safe.endsWith(".md") ? "text/markdown" : safe.endsWith(".txt") ? "text/plain" : undefined);
      const { error } = await supabase.storage.from("cerebro").upload(path, file, { contentType: type });
      if (error) { setState({ busy: false, message: `${file.name}: tipo não aceito. Use PDF, Word (.docx) ou texto.`, bad: true }); continue; }
      const result = await registerBrainDocument({ slug, path, name: file.name, size: file.size });
      setState("error" in result
        ? { busy: false, message: `${file.name}: ${result.error}`, bad: true }
        : { busy: false, message: `${file.name}: ${result.chars!.toLocaleString("pt-BR")} caracteres aprendidos.` });
    }
    router.refresh();
  }

  return (
    <label className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-accent/40 bg-accent-soft/40 p-6 text-center hover:bg-accent-soft ${state.busy ? "pointer-events-none opacity-70" : ""}`}>
      <span className="text-2xl" aria-hidden>📄</span>
      <span className="font-medium text-accent">{state.busy ? "Enviando e lendo…" : "Enviar PDF, Word ou texto"}</span>
      <span className="text-xs text-muted">Tabela de preços, regulamento, apresentação, roteiro de atendimento… até 10 MB</span>
      <input type="file" multiple accept=".pdf,.docx,.txt,.md,.csv" className="sr-only" disabled={state.busy} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
      {state.message && <span className={`text-sm ${state.bad ? "text-bad" : "text-ok"}`} role="status">{state.message}</span>}
    </label>
  );
}

const LAYER_STYLE: Record<string, string> = {
  cerebro: "bg-ok-soft text-ok", dados: "bg-ok-soft text-ok", menu: "bg-accent-soft text-accent-ink", ia: "bg-warn-soft text-warn", equipe: "bg-bad-soft text-bad",
};
const STARTERS = ["Oi!", "Vocês atendem sábado?", "Quanto custa a limpeza de pele?", "Aceita Pix?", "Vocês fazem micropigmentação?", "Quero falar com uma pessoa", "Hi! Do you open on Saturday?", "Hola, ¿cuánto cuesta?"];

// Simulador de conversa: o dono conversa como um cliente e vê, em cada resposta, quem respondeu.
export function ReplySimulator({ slug, hasAI, clientId }: { slug: string; hasAI: boolean; clientId: string }) {
  const [turns, setTurns] = useState<SimTurn[]>([]);
  const [text, setText] = useState("");
  const [withAI, setWithAI] = useState(true);
  const [realAI, setRealAI] = useState(false); // testes internos não gastam crédito, a não ser que a pessoa ligue
  const [pending, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [turns]);

  // Áudio como cliente: grava, converte para WAV, manda para a pasta privada e a Naya transcreve e responde.
  const [recording, setRecording] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  async function toggleMic() {
    if (recording) { rec.current?.stop(); return; }
    setMicNote(null);
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { setMicNote("Permita o uso do microfone no navegador."); return; }
    const chunks: Blob[] = [];
    const r = new MediaRecorder(stream);
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecording(false);
      const before = turns;
      setTurns([...before, { from: "cliente", text: "🎤 Áudio… (transcrevendo)" }]);
      start(async () => {
        try {
          const wav = await toWav16k(new Blob(chunks, { type: r.mimeType }));
          const path = `${clientId}/simulador/${crypto.randomUUID()}.wav`;
          const { error } = await createClient().storage.from("conversas").upload(path, wav, { contentType: "audio/wav" });
          if (error) { setTurns(before); setMicNote("Não foi possível enviar o áudio (seu perfil precisa de acesso às Conversas)."); return; }
          const reply = await simulateAudio({ slug, history: before, path, withAI, realAI });
          setTurns([...before, { from: "cliente", text: reply.heard ? `🎤 “${reply.heard}”` : "🎤 Áudio" }, reply]);
        } catch { setTurns(before); setMicNote("Não consegui gravar neste navegador."); }
      });
    };
    rec.current = r;
    r.start();
    setRecording(true);
    setTimeout(() => { if (r.state === "recording") r.stop(); }, 30000);
  }

  function send(message: string) {
    const m = message.trim();
    if (!m || pending) return;
    const history = [...turns, { from: "cliente" as const, text: m }];
    setTurns(history);
    setText("");
    start(async () => {
      const reply = await simulateReply({ slug, history: turns, text: m, withAI, realAI });
      setTurns((t) => [...t, reply]);
    });
  }
  const counts = turns.filter((t) => t.from === "naya").reduce<Record<string, number>>((acc, t) => ({ ...acc, [t.layer ?? "ia"]: (acc[t.layer ?? "ia"] ?? 0) + 1 }), {});
  const answered = Object.values(counts).reduce((a, b) => a + b, 0);
  const free = (counts.cerebro ?? 0) + (counts.dados ?? 0) + (counts.menu ?? 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex max-h-[460px] min-h-[220px] flex-col gap-2 overflow-y-auto rounded-2xl bg-[#efe7dd] p-3">
        {!turns.length && <p className="m-auto max-w-xs text-center text-sm text-[#54656f]">Escreva como se fosse um cliente. Cada resposta mostra se veio do Cérebro, do menu, da IA ou se foi para a equipe.</p>}
        {turns.map((t, i) => t.from === "cliente" ? (
          <p key={i} className="max-w-[80%] self-end whitespace-pre-wrap rounded-xl rounded-br-sm bg-[#d9fdd3] px-3 py-2 text-sm text-[#111b21] shadow-sm">{t.text}</p>
        ) : (
          <div key={i} className="flex max-w-[85%] flex-col gap-1 self-start">
            <div className="whitespace-pre-wrap rounded-xl rounded-bl-sm bg-white px-3 py-2 text-sm text-[#111b21] shadow-sm">
              {t.audioUrl && <audio src={t.audioUrl} controls autoPlay className="mb-1.5 h-9 max-w-[260px]" />}
              {t.text}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className={`rounded-full px-2 py-0.5 font-medium ${LAYER_STYLE[t.layer ?? "ia"]}`}>{LAYER_LABEL[t.layer ?? "ia"]}</span>
              {t.source && <span className="text-[#54656f]">{t.source}</span>}
              {t.language && <span className="rounded-full bg-white px-2 py-0.5 text-[#54656f]">🌎 {LANG_LABEL[t.language]}</span>}
            </div>
            {t.note && <span className="text-[11px] text-[#54656f]">{t.note}</span>}
            {i === turns.length - 1 && t.menu?.length ? (
              <div className="flex flex-wrap gap-1.5">
                {t.menu.map((o, n) => <button key={o} type="button" onClick={() => send(String(n + 1))} className="rounded-full border border-line bg-white px-2.5 py-1 text-xs hover:border-accent">{n + 1}. {t.text.split("\n").find((l) => l.startsWith(`${n + 1}️⃣`))?.replace(/^\d️⃣\s*/, "") ?? MENU_OPTIONS[o as MenuOption]}</button>)}
              </div>
            ) : null}
          </div>
        ))}
        {pending && <span className="self-start rounded-xl bg-white px-3 py-2 text-sm text-[#54656f] shadow-sm">digitando…</span>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Escreva como um cliente…" className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-3 py-2 text-sm" />
        <button type="button" onClick={toggleMic} disabled={pending && !recording} aria-pressed={recording} title={recording ? "Parar e enviar" : "Falar como cliente (até 30 s)"}
          className={`rounded-lg border px-3 text-sm ${recording ? "animate-pulse border-bad bg-bad-soft text-bad" : "border-line hover:border-accent"}`}>{recording ? "■ Enviar áudio" : "🎤"}</button>
        <button disabled={pending || !text.trim()} className={buttonClass}>Enviar</button>
      </form>
      {micNote && <p className="text-xs text-bad">{micNote}</p>}
      <div className="flex flex-wrap gap-1.5">
        {STARTERS.map((s) => <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-line px-2.5 py-1 text-xs text-muted hover:border-accent hover:text-accent">{s}</button>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        {answered ? <span>{free} de {answered} respostas sem usar IA ({Math.round((free / answered) * 100)}%)</span> : <span />}
        <span className="flex items-center gap-3">
          {hasAI && (
            <label className={`flex items-center gap-1.5 ${realAI ? "font-medium text-warn" : ""}`} title="Desligado: mostra o que a IA usaria do Cérebro, sem custo. Ligado: a IA responde de verdade e gasta crédito da sua chave.">
              <input type="checkbox" checked={realAI} onChange={(e) => setRealAI(e.target.checked)} /> Chamar a IA de verdade (gasta crédito)
            </label>
          )}
          {!hasAI && <label className="flex items-center gap-1.5"><input type="checkbox" checked={withAI} onChange={(e) => setWithAI(e.target.checked)} /> Simular com a IA ligada</label>}
          {turns.length > 0 && <button type="button" onClick={() => setTurns([])} className="hover:text-accent">Recomeçar</button>}
        </span>
      </div>
    </div>
  );
}

