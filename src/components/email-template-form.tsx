"use client";

import { useRef, useState } from "react";
import { createTemplate, saveTemplate } from "@/app/c/[slug]/campanhas/email-marketing/actions";
import { EmailTestSend } from "@/components/email-test-send";
import { buttonClass, inputClass } from "@/components/ui";
import { type LogoTone, EMAIL_EXAMPLE_VARS, EMAIL_LIMITS, EMAIL_VARS, buildMarketingEmail, renderEmailText } from "@/lib/email-marketing-rules";

export type TemplateValue = { id?: string; name: string; subject: string; body: string; button_label: string; button_url: string };

// Formulário + prévia (sem editor visual): a prévia usa o mesmo layout fixo do envio e dados de exemplo.
export function EmailTemplateForm({ slug, value, companyName, primary, logoUrl, headerTone, disabled = false, references = [] }: { slug: string; value: TemplateValue; companyName: string; primary: string; logoUrl: string | null; headerTone: LogoTone; disabled?: boolean; references?: { id: string; name: string | null }[] }) {
  const [v, setV] = useState(value);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const set = (patch: Partial<TemplateValue>) => setV((x) => ({ ...x, ...patch }));
  const vars = { ...EMAIL_EXAMPLE_VARS, empresa: companyName || EMAIL_EXAMPLE_VARS.empresa };

  function insert(key: string) {
    const el = bodyRef.current;
    const [a, b] = el ? [el.selectionStart, el.selectionEnd] : [v.body.length, v.body.length];
    const token = `{${key}}`;
    set({ body: v.body.slice(0, a) + token + v.body.slice(b) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + token.length, a + token.length); });
  }
  const mail = buildMarketingEmail({
    companyName, primary, logoUrl, headerTone, body: renderEmailText(v.body || "…", vars), buttonLabel: v.button_label ? renderEmailText(v.button_label, vars) : null,
    buttonUrl: v.button_url || null, footerLines: [companyName], unsubscribeUrl: "#",
  });

  return (
    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1fr_1fr]">
      <form action={value.id ? saveTemplate : createTemplate} className="flex flex-col gap-4">
        <input type="hidden" name="slug" value={slug} />
        {value.id && <input type="hidden" name="id" value={value.id} />}
        <label className="flex flex-col gap-1 text-xs text-muted">Nome interno (só a equipe vê)
          <input name="name" required maxLength={EMAIL_LIMITS.maxName} value={v.name} onChange={(e) => set({ name: e.target.value })} className={inputClass} disabled={disabled} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">Assunto
          <input name="subject" required maxLength={EMAIL_LIMITS.maxSubject} value={v.subject} onChange={(e) => set({ subject: e.target.value })} className={inputClass} disabled={disabled} />
        </label>
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            Inserir:
            {Object.entries(EMAIL_VARS).map(([k, x]) => (
              <button type="button" key={k} onClick={() => insert(k)} disabled={disabled} title={x.label} className="rounded-md border border-line bg-ground px-2 py-0.5 hover:border-accent">{x.label}</button>
            ))}
          </div>
          <label className="flex flex-col gap-1 text-xs text-muted">Conteúdo
            <textarea ref={bodyRef} name="body" required rows={9} maxLength={EMAIL_LIMITS.maxBody} value={v.body} onChange={(e) => set({ body: e.target.value })} className={inputClass} disabled={disabled} />
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-muted">Botão (opcional): texto
            <input name="button_label" maxLength={EMAIL_LIMITS.maxButtonLabel} value={v.button_label} onChange={(e) => set({ button_label: e.target.value })} className={inputClass} placeholder="Ex.: Agendar agora" disabled={disabled} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">Botão: endereço (https://…)
            <input name="button_url" type="url" value={v.button_url} onChange={(e) => set({ button_url: e.target.value })} className={inputClass} placeholder="https://" disabled={disabled} />
          </label>
        </div>
        <p className="text-xs text-muted">O cabeçalho (logo e cor do Kit da marca) e o rodapé com o link para deixar de receber e-mails entram sozinhos em todo e-mail de marketing.</p>
        {!disabled && <button className={`${buttonClass} self-start`}>{value.id ? "Salvar template" : "Criar template"}</button>}
      </form>
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted">Prévia, com dados de exemplo — Assunto: <strong className="text-ink">{renderEmailText(v.subject, vars) || "…"}</strong></span>
        <iframe title="Prévia do e-mail" srcDoc={mail.html} sandbox="" className="h-[560px] w-full rounded-xl border border-line bg-white" />
        {!disabled && <EmailTestSend slug={slug} templateId={value.id ?? null} subject={v.subject} body={v.body} buttonLabel={v.button_label} buttonUrl={v.button_url} references={references} />}
      </div>
    </div>
  );
}
