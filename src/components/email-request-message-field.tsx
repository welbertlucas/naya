"use client";

import { useRef, useState } from "react";
import { saveEmailRequestText } from "@/app/c/[slug]/maquinas/actions";
import { buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { EMAIL_REQUEST_MAX_CHARS, EMAIL_REQUEST_VARS, renderEmailRequest } from "@/lib/lead-rules";

// Mensagem que pede o e-mail ao contato que ainda não tem e-mail cadastrado: botões para inserir o nome sem digitar chaves, prévia com dados de exemplo e "Restaurar texto padrão".
// Editada só no cartão "Cadastro do e-mail do contato" de Máquinas (Primeiro atendimento). A empresa não vai no formulário: a ação a decide pela sessão.
// "action": por padrão a de Máquinas; Configurações › Conversas passa a sua (volta para a mesma tela).
export function EmailRequestMessageField({ slug, text, action = saveEmailRequestText }: { slug: string; text: string; action?: (form: FormData) => Promise<void> }) {
  const [value, setValue] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);

  function insert(key: string) {
    const el = ref.current;
    const at = el ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
    const token = `${at[0] > 0 && !/\s/.test(value[at[0] - 1]) ? " " : ""}{${key}}`;
    setValue((v) => v.slice(0, at[0]) + token + v.slice(at[1]));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at[0] + token.length, at[0] + token.length); });
  }
  const mentionsEmail = /e-?mail/i.test(value);

  return (
    <form action={action} className="flex flex-col gap-3" data-email-request-field>
      <input type="hidden" name="slug" value={slug} />
      <label className="flex flex-col gap-1 text-xs text-muted">Mensagem
        <textarea ref={ref} name="text" rows={7} required maxLength={EMAIL_REQUEST_MAX_CHARS} value={value} onChange={(e) => setValue(e.target.value)} className={inputClass} />
      </label>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted">Inserir:</span>
        {Object.entries(EMAIL_REQUEST_VARS).map(([k, v]) => (
          <button key={k} type="button" onClick={() => insert(k)} className="rounded-full border border-line px-2.5 py-1 hover:border-accent hover:text-accent">{v.label}</button>
        ))}
      </div>
      <p className={`text-xs ${mentionsEmail ? "text-muted" : "text-warn"}`}>
        {mentionsEmail
          ? "Explique na mensagem que o e-mail precisa ser válido: sem um e-mail válido a Naya não continua o atendimento. Sem o nome do cliente cadastrado, o nome é omitido (“Olá!”)."
          : "A mensagem precisa pedir o e-mail do cliente."}
      </p>
      <div className="rounded-lg border border-dashed border-line bg-ground p-3 text-sm">
        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted">Como o cliente vai ver (exemplo)</span>
        <p className="whitespace-pre-wrap">{renderEmailRequest(value, { name: EMAIL_REQUEST_VARS.nome.example, company: EMAIL_REQUEST_VARS.empresa.example }) || "…"}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={buttonClass}>Salvar mensagem</button>
        <button name="restore" value="1" formNoValidate className={ghostButtonClass}>Restaurar texto padrão</button>
      </div>
    </form>
  );
}
