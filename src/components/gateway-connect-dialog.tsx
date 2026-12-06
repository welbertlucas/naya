"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, ghostButtonClass } from "@/components/ui";
import { createConnectFlow, type FlowView } from "@/lib/gateway/connect-flow";
import type { ConnectResult } from "@/lib/gateway/connect";

// "Conectar WhatsApp" pelo celular (F44). O QR fica só no estado React: sem storage, sem log, sem analytics.
export const RISK_NOTICE = "Esta conexão usa o WhatsApp pelo celular e não é a integração oficial da Meta. O WhatsApp pode limitar ou bloquear a conta. Recomendamos usar um número dedicado.";
export const STEPS = ["Abra o WhatsApp no celular.", "Vá em “Aparelhos conectados”.", "Toque em “Conectar aparelho”.", "Escaneie o QR Code."];
export const PHONE_STEPS = ["No celular com este número, abra o WhatsApp.", "Vá em “Aparelhos conectados” e toque em “Conectar aparelho”.", "Toque em “Conectar com número de telefone”.", "Digite o código abaixo."];
// F44 (06/12/2026): o código de 8 letras falhou no teste real com a Evolution 2.3.7 (ver docs/FALTA.md). Fica escondido até haver correção; o fluxo continua no código.
export const PAIRING_CODE_ENABLED = false;
export const PHONE_HELP = "Use quando não der para escanear o QR Code: por exemplo, longe do computador ou com o número no mesmo celular em que você vê esta tela.";
// Código de 8 letras em dois blocos de 4, como o WhatsApp mostra.
export const formatPairingCode = (code: string) => (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

// A Evolution gera o QR em verde (QRCODE_COLOR padrão). Só na apresentação: cinza + contraste forte levam o escuro a preto e mantêm o fundo branco; o PNG recebido não muda.
export const QR_BLACK = { filter: "grayscale(1) contrast(10)" } as const;

export type ConnectAction = (form: FormData) => Promise<ConnectResult>;

// Parte visual pura (sem hooks): recebe o estado e devolve a tela.
export type PhoneActions = { onAskPhone: () => void; onBackToQr: () => void; onRequestCode: (phone: string) => void };
const noPhone: PhoneActions = { onAskPhone: () => undefined, onBackToQr: () => undefined, onRequestCode: () => undefined };

export function GatewayConnectView({ view, onClose, onRenew, onRetry, phone = noPhone }: { view: FlowView; onClose: () => void; onRenew: () => void; onRetry: () => void; phone?: PhoneActions }) {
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
            {PAIRING_CODE_ENABLED && <button type="button" onClick={phone.onAskPhone} className="self-start text-sm text-accent underline">Conectar com número de telefone</button>}
          </div>
        )}
        {view.kind === "numero" && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => { e.preventDefault(); phone.onRequestCode(String(new FormData(e.currentTarget).get("phone") ?? "")); }}
          >
            <p className="text-sm font-medium">Conectar com número de telefone</p>
            <p className="text-xs text-muted">{PHONE_HELP}</p>
            <label className="flex flex-col gap-1 text-sm">
              Número do WhatsApp que será conectado
              <input name="phone" type="tel" inputMode="tel" autoComplete="off" required maxLength={40} placeholder="(61) 99999-9999" className="rounded-lg border border-line bg-ground px-3 py-2" />
            </label>
            {view.notice && <p role="alert" className="text-sm text-bad">{view.notice}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={view.busy} className={buttonClass}>{view.busy ? "Gerando…" : "Gerar código"}</button>
              <button type="button" onClick={phone.onBackToQr} className={ghostButtonClass}>Voltar ao QR Code</button>
            </div>
          </form>
        )}
        {view.kind === "codigo" && (
          <div className="flex flex-col gap-3">
            {view.stale ? (
              <>
                <p role="status" className="text-sm font-medium">Código expirado</p>
                <p className="text-xs text-muted">Este código não vale mais. Peça outro e digite de novo.</p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium">Digite o código no WhatsApp</p>
                <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">{PHONE_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
                <p aria-label="Código de conexão" className="text-center font-mono text-3xl font-semibold tracking-widest">{formatPairingCode(view.code)}</p>
                <p role="status" className="text-center text-sm">Aguardando conexão…</p>
                <p className="text-center text-xs text-muted">O código muda de tempos em tempos; digite o que está na tela.</p>
              </>
            )}
            {view.notice && <p role="alert" className="text-sm text-bad">{view.notice}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={phone.onAskPhone} disabled={view.busy} className={view.stale ? buttonClass : ghostButtonClass}>Pedir outro código</button>
              <button type="button" onClick={phone.onBackToQr} className={ghostButtonClass}>Voltar ao QR Code</button>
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
  const phone: PhoneActions = {
    onAskPhone: () => flow.current?.askPhone(),
    onBackToQr: () => void flow.current?.backToQr(),
    onRequestCode: (p) => void flow.current?.requestCode(p),
  };
  return <GatewayConnectView view={view} onClose={close} onRenew={() => void flow.current?.renew()} onRetry={() => void flow.current?.retry()} phone={phone} />;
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

// "Refazer conexão" (credencial ausente ou ilegível): confirmação explícita antes de qualquer ação; só depois abre o mesmo modal do "Conectar", com a action de refazer no lugar
// da de conectar (ela devolve o canal e o modal segue para o QR). Nada é feito ao abrir a confirmação.
export const REBUILD_NOTICE = "Refazer a conexão cria uma conexão nova para este WhatsApp: as credenciais antigas deste canal são substituídas e não podem ser recuperadas. Se o celular continuar pareado à conexão antiga, ele pode continuar conectado lá: confira em “Aparelhos conectados” no WhatsApp e desconecte por lá. Depois, escaneie o novo QR Code.";
export function GatewayRebuildView({ stage, onAsk, onConfirm, onCancel }: { stage: "ocioso" | "confirmar"; onAsk: () => void; onConfirm: () => void; onCancel: () => void }) {
  if (stage === "confirmar") {
    return (
      <div role="alertdialog" aria-label="Refazer conexão do WhatsApp" className="flex flex-col gap-2 rounded-lg border border-line bg-ground p-3">
        <p className="text-sm">{REBUILD_NOTICE}</p>
        <div className="flex gap-2"><button type="button" onClick={onConfirm} className={`${buttonClass} bg-bad hover:bg-bad`}>Refazer conexão</button><button type="button" onClick={onCancel} className={ghostButtonClass}>Cancelar</button></div>
      </div>
    );
  }
  return <button type="button" onClick={onAsk} className={`${buttonClass} self-start`}>Refazer conexão</button>;
}
export function GatewayRebuildButton({ slug, rebuild }: { slug: string; rebuild: ConnectAction }) {
  const [stage, setStage] = useState<"ocioso" | "confirmar" | "aberto">("ocioso");
  return (
    <>
      <GatewayRebuildView stage={stage === "confirmar" ? "confirmar" : "ocioso"} onAsk={() => setStage("confirmar")} onConfirm={() => setStage("aberto")} onCancel={() => setStage("ocioso")} />
      {stage === "aberto" && <Dialog slug={slug} connect={rebuild} onClose={() => setStage("ocioso")} />}
    </>
  );
}
