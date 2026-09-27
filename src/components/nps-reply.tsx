"use client";

import { useRef } from "react";
import { replyNps } from "@/app/c/[slug]/actions";
import { buttonClass, ghostButtonClass, inputClass } from "@/components/ui";

// Responder quem avaliou: pela fila do WhatsApp oficial, pelo WhatsApp do próprio atendente ou por e-mail.
// Nos dois últimos, o aplicativo abre com o texto pronto e o sistema registra a resposta.
export function NpsReply(props: {
  slug: string;
  surveyId: string;
  back: string;
  suggestion: string;
  phone: string | null;
  email: string | null;
  company: string;
  optOut?: boolean;
  open?: boolean;
}) {
  const text = useRef<HTMLTextAreaElement>(null);
  const openApp = (url: string) => window.open(url, "_blank", "noopener");
  const body = () => text.current?.value ?? "";
  return (
    <details open={props.open} className="group rounded-lg border border-line bg-ground/60 open:bg-surface">
      <summary className="cursor-pointer list-none px-3 py-1.5 text-sm font-medium text-accent [&::-webkit-details-marker]:hidden">
        Responder <span className="text-xs font-normal text-muted">(WhatsApp ou e-mail)</span>
      </summary>
      <form action={replyNps} className="flex flex-col gap-2 border-t border-line p-3">
        <input type="hidden" name="slug" value={props.slug} />
        <input type="hidden" name="survey_id" value={props.surveyId} />
        <input type="hidden" name="back" value={props.back} />
        <label className="flex flex-col gap-1 text-xs text-muted">
          Mensagem
          <textarea ref={text} name="message" rows={4} required defaultValue={props.suggestion} className={`${inputClass} text-sm`} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button name="mode" value="fila" disabled={props.optOut} className={buttonClass} title={props.optOut ? "Este contato pediu para não receber mensagens automáticas" : "Sai pelo mesmo canal em que o cliente conversou (quando os canais estiverem conectados)"}>
            Enviar pelo canal da conversa
          </button>
          <button
            name="mode"
            value="whatsapp_manual"
            disabled={!props.phone}
            onClick={() => props.phone && openApp(`https://wa.me/${props.phone}?text=${encodeURIComponent(body())}`)}
            className={ghostButtonClass}
            title={props.phone ? "Abre o seu WhatsApp com o texto pronto" : "Contato sem telefone"}
          >
            Abrir no meu WhatsApp
          </button>
          <button
            name="mode"
            value="email"
            disabled={!props.email}
            onClick={() => props.email && openApp(`mailto:${props.email}?subject=${encodeURIComponent(`Sua avaliação na ${props.company}`)}&body=${encodeURIComponent(body())}`)}
            className={ghostButtonClass}
            title={props.email ? `Abre o seu e-mail para ${props.email}` : "Cadastre o e-mail no perfil do cliente"}
          >
            Enviar por e-mail
          </button>
        </div>
        {!props.email && <p className="text-xs text-muted">Sem e-mail cadastrado. Dá para incluir no perfil do cliente.</p>}
      </form>
    </details>
  );
}
