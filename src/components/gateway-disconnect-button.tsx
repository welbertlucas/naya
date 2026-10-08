"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, ghostButtonClass } from "@/components/ui";
import { createDisconnectFlow, type DisconnectView } from "@/lib/gateway/disconnect-flow";
import type { DisconnectResult } from "@/lib/gateway/disconnect";

export type DisconnectAction = (form: FormData) => Promise<DisconnectResult>;

// Parte visual pura: confirmação em duas etapas (desconectar tira o WhatsApp do ar para a Naya).
export function GatewayDisconnectView({ view, onAsk, onConfirm, onCancel }: { view: DisconnectView; onAsk: () => void; onConfirm: () => void; onCancel: () => void }) {
  if (view.kind === "confirmar") {
    return (
      <div role="alertdialog" aria-label="Desconectar WhatsApp" className="flex flex-col gap-2 rounded-lg border border-line bg-ground p-3">
        <p className="text-sm">Desconectar este WhatsApp? A Naya deixa de responder por ele. Você poderá conectar de novo depois, pelo QR Code.</p>
        <div className="flex gap-2"><button type="button" onClick={onConfirm} className={`${buttonClass} bg-bad hover:bg-bad`}>Desconectar</button><button type="button" onClick={onCancel} className={ghostButtonClass}>Cancelar</button></div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {view.kind === "desconectando" && <p role="status" className="text-sm">Desconectando…</p>}
      {view.kind === "pronto" && <p role="status" className="text-sm">WhatsApp desconectado.</p>}
      {view.kind === "erro" && <p role="alert" className="text-sm text-bad">{view.message}</p>}
      {(view.kind === "ocioso" || view.kind === "erro") && <button type="button" onClick={onAsk} className={`${ghostButtonClass} self-start text-bad`}>Desconectar WhatsApp</button>}
    </div>
  );
}

// A action vem da página (server action como prop); o canal é o da própria linha da tela, resolvido de novo pelo servidor (sessão + RLS + permissão).
export function GatewayDisconnectButton({ channelId, disconnect }: { channelId: string; disconnect: DisconnectAction }) {
  const router = useRouter();
  const [view, setView] = useState<DisconnectView>({ kind: "ocioso" });
  const flow = useRef<ReturnType<typeof createDisconnectFlow> | null>(null);
  const disconnectRef = useRef(disconnect);
  useEffect(() => {
    const f = createDisconnectFlow(channelId, {
      disconnect: () => { const form = new FormData(); form.set("channel_id", channelId); return disconnectRef.current(form); },
      fetch: (...a) => fetch(...a),
      setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (t) => window.clearTimeout(t as number),
      onChange: setView, onDone: () => router.refresh(),
    });
    flow.current = f;
    return () => { f.close(); flow.current = null; };
  }, [channelId, router]);
  return <GatewayDisconnectView view={view} onAsk={() => flow.current?.ask()} onConfirm={() => void flow.current?.confirm()} onCancel={() => flow.current?.cancel()} />;
}
