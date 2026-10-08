"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, ghostButtonClass } from "@/components/ui";
import { createConnectFlow, type FlowView } from "@/lib/gateway/connect-flow";
import type { ConnectResult } from "@/lib/gateway/connect";

// "Conectar WhatsApp" pelo celular (F44). O QR fica só no estado React: sem storage, sem log, sem analytics.
export const RISK_NOTICE = "Esta conexão usa o WhatsApp pelo celular e não é a integração oficial da Meta. O WhatsApp pode limitar ou bloquear a conta. Recomendamos usar um número dedicado.";
export const STEPS = ["Abra o WhatsApp no celular.", "Vá em “Aparelhos conectados”.", "Toque em “Conectar aparelho”.", "Escaneie o QR Code."];

// A Evolution gera o QR em verde (QRCODE_COLOR padrão). Só na apresentação: cinza + contraste forte levam o escuro a preto e mantêm o fundo branco; o PNG recebido não muda.
export const QR_BLACK = { filter: "grayscale(1) contrast(10)" } as const;

export type ConnectAction = (form: FormData) => Promise<ConnectResult>;

// Parte visual pura (sem hooks): recebe o estado e devolve a tela.
export function GatewayConnectView({ view, onClose, onRenew, onRetry }: { view: FlowView; onClose: () => void; onRenew: () => void; onRetry: () => void }) {
  return (
    <div role="dialog" aria-modal="true" aria-label="Conectar WhatsApp" className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/40 p-4">
      <div className="my-8 w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold">Conectar WhatsApp</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-xl leading-none text-muted hover:text-ink">×</button>
        </div>
        <p className="mb-3 rounded-lg border border-line bg-ground p-3 text-xs text-muted">{RISK_NOTICE}</p>

        {view.kind === "provisionando" && <p role="status" className="text-sm">Preparando a conexão…</p>}
        {view.kind === "preparando" && <p role="status" className="text-sm">Gerando o código…</p>}
        {view.kind === "erro" && (
          <div className="flex flex-col gap-3">
            <p role="alert" className="text-sm text-bad">{view.message}</p>
            <div className="flex gap-2"><button type="button" onClick={onRetry} className={buttonClass}>Tentar de novo</button><button type="button" onClick={onClose} className={ghostButtonClass}>Fechar</button></div>
          </div>
        )}
        {view.kind === "conectado" && (
          <div className="flex flex-col gap-3">
            <p role="status" className="text-sm font-medium text-ok">WhatsApp conectado.</p>
            <button type="button" onClick={onClose} className={`${buttonClass} self-start`}>Fechar</button>
          </div>
        )}
        {view.kind === "qr" && view.stale && (
          <div className="flex flex-col gap-3">
            <p role="status" className="text-sm font-medium">QR Code expirado</p>
            <p className="text-xs text-muted">Este código não vale mais. Gere um novo e escaneie de novo.</p>
            {view.notice && <p role="alert" className="text-sm text-bad">{view.notice}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onRenew} disabled={view.busy} className={buttonClass}>Gerar novo QR</button>
              <button type="button" onClick={onClose} className={ghostButtonClass}>Fechar</button>
            </div>
          </div>
        )}
        {view.kind === "qr" && !view.stale && (
          <div className="flex flex-col gap-3">
            <p className="text-sm font-medium">Escaneie o QR Code com o WhatsApp</p>
            <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">{STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
            <div className="flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={view.qr} alt="QR Code para conectar o WhatsApp" width={256} height={256} className="rounded bg-white p-2" style={QR_BLACK} />
            </div>
            <p role="status" className="text-center text-sm">Aguardando conexão…</p>
            <p className="text-center text-xs text-muted">O código muda de tempos em tempos; escaneie o que está na tela.</p>
            {view.notice && <p role="alert" className="text-sm text-bad">{view.notice}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onRenew} disabled={view.busy} className={ghostButtonClass}>Gerar novo QR</button>
              <button type="button" onClick={onClose} className={ghostButtonClass}>Fechar</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Dialog({ slug, connect, onClose }: { slug: string; connect: ConnectAction; onClose: () => void }) {
  const router = useRouter();
  const [view, setView] = useState<FlowView>({ kind: "provisionando" });
  const flow = useRef<ReturnType<typeof createConnectFlow> | null>(null);
  const connectRef = useRef(connect);
  useEffect(() => {
    const f = createConnectFlow({
      connect: () => { const form = new FormData(); form.set("slug", slug); return connectRef.current(form); },
      fetch: (...a) => fetch(...a),
      setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (t) => window.clearTimeout(t as number),
      isVisible: () => document.visibilityState !== "hidden",
      onVisibilityChange: (cb) => { document.addEventListener("visibilitychange", cb); return () => document.removeEventListener("visibilitychange", cb); },
      onChange: setView, onConnected: () => router.refresh(),
    });
    flow.current = f;
    void f.start();
    return () => { f.close(); flow.current = null; };
  }, [slug, router]);
  const close = () => { flow.current?.close(); onClose(); router.refresh(); };
  return <GatewayConnectView view={view} onClose={close} onRenew={() => void flow.current?.renew()} onRetry={() => void flow.current?.retry()} />;
}

// Botão do card: abre o modal. A action vem da página (server action passada como prop), sem lógica de provisionamento aqui.
export function GatewayConnectButton({ slug, connect, label }: { slug: string; connect: ConnectAction; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${buttonClass} self-start`}>{label}</button>
      {open && <Dialog slug={slug} connect={connect} onClose={() => setOpen(false)} />}
    </>
  );
}
