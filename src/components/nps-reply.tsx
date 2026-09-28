"use client";

import { useState } from "react";
import { replyNps } from "@/app/c/[slug]/actions";
import { buttonClass, inputClass } from "@/components/ui";

type Mode = "whatsapp_manual" | "email" | "fila";

// Responder quem avaliou: pelo WhatsApp (abre o app com o texto pronto), por e-mail (abre o e-mail) ou pelo canal da conversa.
// Sem telefone ou e-mail no cadastro, dá para digitar na hora: fica salvo no contato.
export function NpsReply(props: {
  slug: string; surveyId: string; back: string; suggestion: string;
  phone: string | null; email: string | null; company: string; optOut?: boolean; open?: boolean;
}) {
  const [mode, setMode] = useState<Mode | null>(props.open ? "whatsapp_manual" : null);
  const [text, setText] = useState(props.suggestion);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const digits = (props.phone ?? phone).replace(/\D/g, "");
  const waNumber = digits.length >= 10 ? (digits.length <= 11 ? `55${digits}` : digits) : null;
  const mail = props.email ?? (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null);
  const open = (url: string) => window.open(url, "_blank", "noopener");
  const tab = (m: Mode, label: string) => (
    <button type="button" onClick={() => setMode(mode === m ? null : m)}
      className={`rounded-lg border px-3 py-1.5 text-sm ${mode === m ? "border-accent bg-accent text-white" : "border-line bg-surface hover:border-accent hover:text-accent"}`}>{label}</button>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted">Responder por:</span>
        {tab("whatsapp_manual", "💬 WhatsApp")}
        {tab("email", "✉️ E-mail")}
        {!props.optOut && tab("fila", "📨 Canal da conversa")}
      </div>
      {mode && (
        <form action={replyNps} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
          <input type="hidden" name="slug" value={props.slug} />
          <input type="hidden" name="survey_id" value={props.surveyId} />
          <input type="hidden" name="back" value={props.back} />
          <input type="hidden" name="mode" value={mode} />
          {mode === "whatsapp_manual" && !props.phone && (
            <label className="flex flex-col gap-1 text-xs text-muted">Celular do cliente (fica salvo no cadastro)
              <input name="new_phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="(11) 98765-4321" className={inputClass} />
            </label>
          )}
          {mode === "email" && !props.email && (
            <label className="flex flex-col gap-1 text-xs text-muted">E-mail do cliente (fica salvo no cadastro)
              <input name="new_email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@email.com" className={inputClass} />
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-muted">Mensagem
            <textarea name="message" rows={4} required value={text} onChange={(e) => setText(e.target.value)} className={`${inputClass} text-sm`} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {mode === "whatsapp_manual" && (
              <button disabled={!waNumber} onClick={() => waNumber && open(`https://wa.me/${waNumber}?text=${encodeURIComponent(text)}`)} className={buttonClass}>
                Abrir o WhatsApp e registrar
              </button>
            )}
            {mode === "email" && (
              <button disabled={!mail} onClick={() => mail && open(`mailto:${mail}?subject=${encodeURIComponent(`Sua avaliação na ${props.company}`)}&body=${encodeURIComponent(text)}`)} className={buttonClass}>
                Abrir o e-mail e registrar
              </button>
            )}
            {mode === "fila" && <button className={buttonClass}>Registrar e enviar pelo canal</button>}
            <span className="text-xs text-muted">
              {mode === "whatsapp_manual" ? "Abre o WhatsApp de quem está respondendo, com o texto pronto." : mode === "email" ? "Abre o seu programa de e-mail com o texto pronto." : "Sai pelo mesmo canal em que o cliente conversou, quando os canais estiverem conectados."}
            </span>
          </div>
        </form>
      )}
    </div>
  );
}
