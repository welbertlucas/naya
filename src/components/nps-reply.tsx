"use client";

import { useState } from "react";
import { replyNps } from "@/app/c/[slug]/actions";
import { buttonClass, ChatIcon, inputClass, MailIcon } from "@/components/ui";

type Mode = "email" | "fila";

// Responder quem avaliou: centralizado em dois jeitos, sempre pelo mesmo lugar por onde o cliente já fala com a
// empresa. "Canal da conversa" sai de verdade pelo canal (WhatsApp, Telegram, site) da última conversa do
// contato; sem e-mail no cadastro, dá para digitar na hora e fica salvo no contato.
export function NpsReply(props: {
  slug: string; surveyId: string; back: string; suggestion: string;
  hasConversation: boolean; email: string | null; company: string; optOut?: boolean; open?: boolean;
}) {
  const [mode, setMode] = useState<Mode | null>(props.open ? (props.hasConversation ? "fila" : "email") : null);
  const [text, setText] = useState(props.suggestion);
  const [email, setEmail] = useState("");
  const mail = props.email ?? (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null);
  const open = (url: string) => window.open(url, "_blank", "noopener");
  const tab = (m: Mode, icon: React.ReactNode, label: string) => (
    <button type="button" onClick={() => setMode(mode === m ? null : m)}
      className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm ${mode === m ? "border-accent bg-accent text-white" : "border-line bg-surface hover:border-accent hover:text-accent"}`}>{icon}{label}</button>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted">Responder por:</span>
        {!props.optOut && props.hasConversation && tab("fila", <ChatIcon />, "Canal da conversa")}
        {tab("email", <MailIcon />, "E-mail")}
      </div>
      {mode && (
        <form action={replyNps} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
          <input type="hidden" name="slug" value={props.slug} />
          <input type="hidden" name="survey_id" value={props.surveyId} />
          <input type="hidden" name="back" value={props.back} />
          <input type="hidden" name="mode" value={mode} />
          {mode === "email" && !props.email && (
            <label className="flex flex-col gap-1 text-xs text-muted">E-mail do cliente (fica salvo no cadastro)
              <input name="new_email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@email.com" className={inputClass} />
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-muted">Mensagem
            <textarea name="message" rows={4} required value={text} onChange={(e) => setText(e.target.value)} className={`${inputClass} text-sm`} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {mode === "email" && (
              <button disabled={!mail} onClick={() => mail && open(`mailto:${mail}?subject=${encodeURIComponent(`Sua avaliação na ${props.company}`)}&body=${encodeURIComponent(text)}`)} className={buttonClass}>
                Abrir o e-mail e registrar
              </button>
            )}
            {mode === "fila" && <button className={buttonClass}>Enviar pelo canal da conversa</button>}
            <span className="text-xs text-muted">
              {mode === "email" ? "Abre o seu programa de e-mail com o texto pronto." : "Sai pelo mesmo canal em que o cliente conversou (WhatsApp, Telegram ou site)."}
            </span>
          </div>
        </form>
      )}
    </div>
  );
}
