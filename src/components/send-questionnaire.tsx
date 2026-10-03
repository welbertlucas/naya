"use client";

import { useState, useTransition } from "react";
import { sendQuestionnaireAction, type PickerContact } from "@/app/c/[slug]/questionarios/actions";
import { ContactPicker } from "@/components/contact-picker";
import { CopyButton } from "@/components/copy-button";
import { buttonClass, ghostButtonClass } from "@/components/ui";
import { VIAS, viaProblem, type Via } from "@/lib/questionnaire-rules";
import type { SendResult } from "@/lib/questionnaire-send";

// Os dois caminhos de envio, com o mesmo núcleo e a mesma ação:
//   ficha do contato  → + Enviar questionário → escolher o questionário → como enviar
//   tela do questionário → Enviar → selecionar o contato → como enviar
// O contato (ou o questionário) já vem do contexto: nunca se pede de novo nome, telefone ou e-mail. Sempre dentro da Naya.
type Target = { id: string; name: string | null; email: string | null; hasWhatsapp: boolean; optedOut: boolean };
type Sender = { own: boolean; address: string }; // de quem sai o e-mail: remetente da empresa ou padrão da Naya

function Channels({ via, setVia, contact, sender }: { via: Via | null; setVia: (v: Via) => void; contact: Target; sender: Sender }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">Como deseja enviar?</legend>
      {VIAS.map((v) => {
        const problem = viaProblem(v.key, { email: contact.email, optedOut: contact.optedOut, hasWhatsapp: contact.hasWhatsapp });
        return (
          <label key={v.key} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${problem ? "border-line opacity-60" : via === v.key ? "border-accent bg-accent-soft" : "border-line hover:border-accent"}`}>
            <input type="radio" name="canal" value={v.key} disabled={!!problem} checked={via === v.key} onChange={() => setVia(v.key)} className="mt-1" />
            <span><b className="font-medium">{v.label}</b>
              {problem && <span className="block text-xs text-muted">{problem}</span>}
              {!problem && v.key === "email" && <span className={`block text-xs ${sender.own ? "text-muted" : "text-warn"}`}>{sender.own ? `Sai de ${sender.address}` : `Sai pelo remetente padrão da Naya (${sender.address}), não pelo domínio da sua empresa`}</span>}
              {!problem && v.key === "link" && <span className="block text-xs text-muted">Só copia o link: o estado continua Pendente até enviar ou responder.</span>}</span>
          </label>
        );
      })}
    </fieldset>
  );
}

function Result({ r, onClose }: { r: SendResult; onClose: () => void }) {
  return (
    <div role="status" className={`flex flex-col gap-2 rounded-lg px-4 py-3 text-sm ${r.ok ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"}`}>
      <p>{r.message}</p>
      {r.link && <div className="flex flex-wrap items-center gap-3 text-ink"><code className="break-all rounded bg-white px-2 py-1 text-xs">{r.link}</code><CopyButton text={r.link} /></div>}
      <button type="button" onClick={onClose} className="self-start text-xs text-muted hover:text-ink hover:underline">Fechar</button>
    </div>
  );
}

function useSend(slug: string) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<SendResult | null>(null);
  const send = (input: { contactIds: string[]; questionnaireId: string; via: string }) => start(async () => setResult(await sendQuestionnaireAction(slug, input)));
  return { pending, result, send, clear: () => setResult(null) };
}

// A partir da ficha do contato.
export function SendFromContact({ slug, contact, questionnaires, sender }: { slug: string; contact: Target; questionnaires: { id: string; name: string }[]; sender: Sender }) {
  const [open, setOpen] = useState(false);
  const [qid, setQid] = useState<string | null>(null);
  const [via, setVia] = useState<Via | null>(null);
  const { pending, result, send, clear } = useSend(slug);
  if (questionnaires.length === 0) return <p className="text-xs text-muted">Não há questionário ativo e publicado para enviar.</p>;
  const close = () => { setOpen(false); setQid(null); setVia(null); clear(); };
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={`${ghostButtonClass} self-start`}>+ Enviar questionário</button>;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-ground p-3">
      {result ? <Result r={result} onClose={close} /> : (
        <>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm font-medium">Selecionar questionário</legend>
            {questionnaires.map((q) => <label key={q.id} className="flex items-center gap-2 text-sm"><input type="radio" name="questionario" checked={qid === q.id} onChange={() => setQid(q.id)} /> {q.name}</label>)}
          </fieldset>
          {qid && <Channels via={via} setVia={setVia} contact={contact} sender={sender} />}
          <div className="flex gap-2">
            <button type="button" disabled={!qid || !via || pending} onClick={() => send({ contactIds: [contact.id], questionnaireId: qid!, via: via! })} className={`${buttonClass} disabled:opacity-50`}>{pending ? "Enviando…" : `Enviar para ${contact.name ?? "o contato"}`}</button>
            <button type="button" onClick={close} className={ghostButtonClass}>Cancelar</button>
          </div>
        </>
      )}
    </div>
  );
}

// A partir da tela do questionário.
export function SendFromQuestionnaire({ slug, questionnaire, sender }: { slug: string; questionnaire: { id: string; name: string }; sender: Sender }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<PickerContact[]>([]);
  const [via, setVia] = useState<Via | null>(null);
  const { pending, result, send, clear } = useSend(slug);
  const contact = picked[0] ?? null;
  const close = () => { setOpen(false); setPicked([]); setVia(null); clear(); };
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={buttonClass}>Enviar questionário</button>;
  return (
    <div className="flex flex-col gap-3">
      {result ? <Result r={result} onClose={close} /> : (
        <>
          <h3 className="text-sm font-medium">Selecionar contato</h3>
          <ContactPicker slug={slug} value={picked.map((c) => c.id)} onChange={(_ids, list) => { setPicked(list); setVia(null); }} />
          {contact && <Channels via={via} setVia={setVia} contact={{ id: contact.id, name: contact.name, email: contact.email, hasWhatsapp: contact.hasWhatsapp, optedOut: contact.optedOut }} sender={sender} />}
          <div className="flex gap-2">
            <button type="button" disabled={!contact || !via || pending} onClick={() => send({ contactIds: picked.map((c) => c.id), questionnaireId: questionnaire.id, via: via! })} className={`${buttonClass} disabled:opacity-50`}>{pending ? "Enviando…" : contact ? `Enviar para ${contact.name ?? "o contato"}` : "Enviar"}</button>
            <button type="button" onClick={close} className={ghostButtonClass}>Cancelar</button>
          </div>
        </>
      )}
    </div>
  );
}
