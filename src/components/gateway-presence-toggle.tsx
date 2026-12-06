"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createPresenceFlow, type PresenceView } from "@/lib/gateway/presence-flow";
import type { PresenceResult } from "@/lib/gateway/presence-setting";

export type PresenceAction = (form: FormData) => Promise<PresenceResult>;

// Parte visual pura. O interruptor só muda depois que o servidor confirma o valor gravado: enquanto salva fica travado, e se falhar mostra o erro e continua no valor do banco.
export const PRESENCE_TEXT = {
  label: "Mostrar digitando/gravando antes de responder",
  description: "A Naya poderá mostrar “digitando…” ou “gravando áudio…” enquanto prepara a resposta, conforme o tipo de resposta e o que este canal permite. Só vale quando a Naya responde por este WhatsApp.",
};
// F55 (a): a IA só responde por este WhatsApp com esta opção ligada (settings.ai_reply).
export const AI_REPLY_TEXT = {
  label: "A Naya responde neste WhatsApp",
  description: "Ligado, a Naya responde sozinha às mensagens dos clientes. Desligado, as mensagens só chegam ao painel para a equipe responder. Quando alguém da equipe responde pelo celular, a conversa passa para atendimento humano e a Naya para de responder nela.",
};
type ToggleText = { label: string; description: string };

export function GatewayPresenceView({ enabled, saving, error, onToggle, text = PRESENCE_TEXT, kind = "presence" }: { enabled: boolean; saving: boolean; error: string | null; onToggle: () => void; text?: ToggleText; kind?: "presence" | "ai-reply" }) {
  const id = useId();
  return (
    <div {...(kind === "presence" ? { "data-presence-control": "" } : { "data-ai-reply-control": "" })} className="flex flex-col gap-1.5 rounded-lg border border-line p-3">
      <div className="flex items-center justify-between gap-3">
        <span id={`${id}-label`} className="text-sm font-semibold">{text.label}</span>
        <span className="flex items-center gap-2">
          <span className="text-sm text-muted">{enabled ? "Ligado" : "Desligado"}</span>
          <button type="button" role="switch" aria-checked={enabled} aria-labelledby={`${id}-label`} aria-describedby={`${id}-desc`} disabled={saving} onClick={onToggle}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${enabled ? "bg-ok" : "bg-muted/40"}`}>
            <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-all ${enabled ? "left-[18px]" : "left-0.5"}`} />
          </button>
        </span>
      </div>
      <p id={`${id}-desc`} className="text-xs text-muted">{text.description}</p>
      {saving && <p role="status" className="text-sm">Salvando…</p>}
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
    </div>
  );
}

// O valor inicial vem do banco (props da página). A action roda no servidor e confirma o que ficou gravado; a tela adota esse valor e atualiza a página.
export function GatewayPresenceToggle({ channelId, enabled, action, text, kind }: { channelId: string; enabled: boolean; action: PresenceAction; text?: ToggleText; kind?: "presence" | "ai-reply" }) {
  const router = useRouter();
  const [view, setView] = useState<PresenceView>({ enabled, saving: false, error: null });
  const flow = useRef<ReturnType<typeof createPresenceFlow> | null>(null);
  const actionRef = useRef(action);
  useEffect(() => {
    const f = createPresenceFlow({ channelId, enabled, save: (form) => actionRef.current(form), onChange: setView, onDone: () => router.refresh() });
    flow.current = f;
    return () => { flow.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o fluxo é recriado só ao trocar de canal; o valor novo do banco entra por sync
  }, [channelId, router]);
  useEffect(() => flow.current?.sync(enabled), [enabled]);
  return <GatewayPresenceView enabled={view.enabled} saving={view.saving} error={view.error} onToggle={() => void flow.current?.toggle()} text={text} kind={kind} />;
}
