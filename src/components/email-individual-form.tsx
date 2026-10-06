"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { sendIndividual } from "@/app/c/[slug]/campanhas/email-marketing/individual/actions";
import { EmailTestSend } from "@/components/email-test-send";
import { Notice, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { type LogoTone, EMAIL_LIMITS, MARKETING_VARS, EMAIL_VARS, buildMarketingEmail, renderEmailText } from "@/lib/email-marketing-rules";

export type IndividualTemplate = { id: string; name: string; subject: string; body: string; button_label: string | null; button_url: string | null };

// Envio individual: escolhe o template, edita assunto e conteúdo SÓ para este envio (o template nunca muda), vê a prévia com os
// dados do contato e confirma. O destinatário é só exibido: o servidor busca o e-mail do contato de novo ao enviar.
export function EmailIndividualForm({ slug, contact, templates, vars, companyName, primary, logoUrl, headerTone, backHref, initialTemplateId }: {
  slug: string; contact: { id: string; name: string | null; email: string }; templates: IndividualTemplate[]; vars: Record<string, string>;
  companyName: string; primary: string; logoUrl: string | null; headerTone: LogoTone; backHref: string; initialTemplateId: string;
}) {
  const first = templates.find((t) => t.id === initialTemplateId) ?? templates.find((t) => t) ?? null;
  const [templateId, setTemplateId] = useState(first?.id ?? "");
  const [subject, setSubject] = useState(first?.subject ?? "");
  const [body, setBody] = useState(first?.body ?? "");
  const [confirming, setConfirming] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(sendIndividual, null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const template = templates.find((t) => t.id === templateId) ?? null;

  // Nova tentativa depois de um erro = novo pedido (o anterior fica registrado e não é reaproveitado).
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state && !state.ok) { setRequestId(crypto.randomUUID()); setConfirming(false); }
  }

  function pick(id: string) {
    const t = templates.find((x) => x.id === id);
    setTemplateId(id);
    if (t) { setSubject(t.subject); setBody(t.body); }
  }
  function insert(key: string) {
    const el = bodyRef.current;
    const [a, b] = el ? [el.selectionStart, el.selectionEnd] : [body.length, body.length];
    const token = `{${key}}`;
    setBody(body.slice(0, a) + token + body.slice(b));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + token.length, a + token.length); });
  }
  const label = template?.button_label ? renderEmailText(template.button_label, vars) : null;
  const mail = buildMarketingEmail({
    companyName, primary, logoUrl, headerTone, body: renderEmailText(body || "…", vars), buttonLabel: label, buttonUrl: template?.button_url ?? null,
    footerLines: [companyName], unsubscribeUrl: "#",
  });
  const previewSubject = renderEmailText(subject, vars);

  if (state?.ok) {
    return (
      <div className="flex flex-col gap-3">
        <Notice tone="ok">E-mail enviado para {contact.email}. Ele já aparece no histórico do contato.</Notice>
        <Link href={backHref} className={`${buttonClass} self-start`}>Voltar</Link>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1fr_1fr]">
      <form action={action} onSubmit={(e) => { if (!confirming) e.preventDefault(); }} className="flex flex-col gap-4">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="contact_id" value={contact.id} />
        <input type="hidden" name="template_id" value={templateId} />
        <input type="hidden" name="request_id" value={requestId} />
        {state && !state.ok && <Notice tone="bad">{state.message}</Notice>}
        <div className="rounded-lg border border-line bg-ground px-3 py-2 text-sm"><span className="text-muted">Para:</span> <strong>{contact.name ?? "Sem nome"}</strong> &lt;{contact.email}&gt;</div>
        <label className="flex flex-col gap-1 text-xs text-muted">Template
          <select value={templateId} onChange={(e) => pick(e.target.value)} className={inputClass} disabled={pending}>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">Assunto
          <input name="subject" required maxLength={EMAIL_LIMITS.maxSubject} value={subject} onChange={(e) => setSubject(e.target.value)} className={inputClass} disabled={pending} />
        </label>
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            Inserir:
            {MARKETING_VARS.map((k) => (
              <button type="button" key={k} onClick={() => insert(k)} disabled={pending} className="rounded-md border border-line bg-ground px-2 py-0.5 hover:border-accent">{EMAIL_VARS[k].label}</button>
            ))}
          </div>
          <label className="flex flex-col gap-1 text-xs text-muted">Conteúdo
            <textarea ref={bodyRef} name="body" required rows={10} maxLength={EMAIL_LIMITS.maxBody} value={body} onChange={(e) => setBody(e.target.value)} className={inputClass} disabled={pending} />
          </label>
        </div>
        <p className="text-xs text-muted">As alterações valem só para este envio: o template original não muda. O cabeçalho e o rodapé com o link para deixar de receber e-mails entram sozinhos.</p>
        {confirming ? (
          <div role="alertdialog" aria-label="Confirmar envio" className="flex flex-col gap-2 rounded-xl border border-accent bg-accent-soft p-3 text-sm">
            <span>Enviar agora para <strong>{contact.email}</strong> com o assunto “{previewSubject}”?</span>
            <div className="flex flex-wrap gap-2">
              <button className={buttonClass} disabled={pending}>{pending ? "Enviando…" : "Confirmar e enviar"}</button>
              <button type="button" className={ghostButtonClass} onClick={() => setConfirming(false)} disabled={pending}>Voltar</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={() => setConfirming(true)} disabled={!subject.trim() || !body.trim()}>Enviar</button>
            <Link href={backHref} className={ghostButtonClass}>Cancelar</Link>
          </div>
        )}
      </form>
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted">Prévia com os dados de {contact.name ?? "este contato"} — Assunto: <strong className="text-ink">{previewSubject || "…"}</strong></span>
        <iframe title="Prévia do e-mail" srcDoc={mail.html} sandbox="" className="h-[560px] w-full rounded-xl border border-line bg-white" />
        <EmailTestSend slug={slug} templateId={templateId || null} subject={subject} body={body} buttonLabel={template?.button_label ?? ""} buttonUrl={template?.button_url ?? ""}
          references={[{ id: contact.id, name: contact.name }]} defaultReferenceId={contact.id} />
      </div>
    </div>
  );
}
