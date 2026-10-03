"use client";

import { useState } from "react";
import { buttonClass, ChatIcon, inputClass, MailIcon } from "@/components/ui";
import { CHANNEL_LABEL } from "@/lib/channels";
import type { ReplyOptions } from "@/lib/nps";

type Mode = "fila" | "whatsapp_manual" | "email";

// Responder quem avaliou, canal por canal (as opções vêm de replyOptions, em lib/nps.ts, que explica a regra de cada um):
// - canal da conversa (WhatsApp dentro de 24h, Telegram, chat do site): a Naya envia;
// - WhatsApp pelo aparelho da equipe: abre o WhatsApp com a mensagem pronta e registra o retorno;
// - e-mail: abre o programa de e-mail com o texto pronto e registra o retorno.
export function ReplyChannels({ action, hidden, options, email, suggestion, emailSubject, open }: {
  action: (form: FormData) => void | Promise<void>; hidden: Record<string, string>; options: ReplyOptions; email: string | null;
  suggestion: string; emailSubject: string; open?: boolean;
}) {
  const first: Mode | null = options.direct ? "fila" : options.whatsappManual ? "whatsapp_manual" : "email";
  const [mode, setMode] = useState<Mode | null>(open ? first : null);
  const [text, setText] = useState(suggestion);
  const [typed, setTyped] = useState("");
  const mail = email ?? (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed) ? typed : null);
  const go = (url: string) => window.open(url, "_blank", "noopener");
  const tab = (m: Mode, icon: React.ReactNode, label: string) => (
    <button type="button" onClick={() => setMode(mode === m ? null : m)}
      className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm ${mode === m ? "border-accent bg-accent text-white" : "border-line bg-surface hover:border-accent hover:text-accent"}`}>{icon}{label}</button>
  );
  const directLabel = options.direct ? (options.direct.viaWhatsapp ? "WhatsApp" : CHANNEL_LABEL[options.direct.kind] ?? "Canal da conversa") : "";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted">Responder por:</span>
        {options.direct && tab("fila", <ChatIcon />, directLabel)}
        {options.whatsappManual && tab("whatsapp_manual", <ChatIcon />, "WhatsApp")}
        {tab("email", <MailIcon />, "E-mail")}
      </div>
      {options.note && <p className="text-xs text-warn">{options.note}</p>}
      {mode && (
        <form action={action} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
          {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input type="hidden" name="mode" value={mode} />
          {mode === "email" && !email && (
            <label className="flex flex-col gap-1 text-xs text-muted">E-mail do cliente (fica salvo no cadastro)
              <input name="new_email" type="email" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="cliente@email.com" className={inputClass} />
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-muted">Mensagem
            <textarea name="message" rows={4} required value={text} onChange={(e) => setText(e.target.value)} className={`${inputClass} text-sm`} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {mode === "email" && (
              <button disabled={!mail} onClick={() => mail && go(`mailto:${mail}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(text)}`)} className={buttonClass}>
                Abrir o e-mail e registrar
              </button>
            )}
            {mode === "whatsapp_manual" && options.whatsappManual && (
              <button onClick={() => go(`https://wa.me/${options.whatsappManual!.number}?text=${encodeURIComponent(text)}`)} className={buttonClass}>
                Abrir o WhatsApp e registrar
              </button>
            )}
            {mode === "fila" && <button className={buttonClass}>Enviar pelo {directLabel}</button>}
            <span className="text-xs text-muted">
              {mode === "email" ? "Abre o seu programa de e-mail com o texto pronto."
                : mode === "whatsapp_manual" ? "Abre o seu WhatsApp com a mensagem pronta; você aperta enviar. Não depende do prazo de 24h."
                : options.direct?.viaWhatsapp ? "Sai pelo WhatsApp da empresa (o cliente falou com vocês nas últimas 24h)." : "Sai pelo mesmo canal em que o cliente conversou."}
            </span>
          </div>
        </form>
      )}
    </div>
  );
}
