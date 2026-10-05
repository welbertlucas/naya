"use client";

import { useActionState, useState } from "react";
import { sendTest } from "@/app/c/[slug]/campanhas/email-marketing/individual/actions";
import { Notice, ghostButtonClass, inputClass } from "@/components/ui";

// "Enviar teste": manda o e-mail como está na tela para um endereço que a pessoa digita. Fica fora do <form> principal. O contato de
// referência (opcional) só preenche as variáveis; ele NÃO recebe o e-mail e nada é registrado no histórico dele.
export function EmailTestSend({ slug, templateId, subject, body, buttonLabel, buttonUrl, references, defaultReferenceId = "" }: {
  slug: string; templateId: string | null; subject: string; body: string; buttonLabel: string; buttonUrl: string;
  references: { id: string; name: string | null }[]; defaultReferenceId?: string;
}) {
  const [state, action, pending] = useActionState(sendTest, null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [seen, setSeen] = useState(state);
  if (state !== seen) { setSeen(state); setRequestId(crypto.randomUUID()); } // cada tentativa é um pedido novo

  return (
    <form action={action} className="flex flex-col gap-2 rounded-xl border border-line bg-ground p-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="template_id" value={templateId ?? ""} />
      <input type="hidden" name="subject" value={subject} />
      <input type="hidden" name="body" value={body} />
      <input type="hidden" name="button_label" value={buttonLabel} />
      <input type="hidden" name="button_url" value={buttonUrl} />
      <input type="hidden" name="request_id" value={requestId} />
      <strong className="text-sm">Enviar teste</strong>
      <p className="text-xs text-muted">Envia este e-mail de verdade, como está na tela, só para o endereço abaixo. Não conta como envio de marketing para nenhum contato.</p>
      <label className="flex flex-col gap-1 text-xs text-muted">Enviar o teste para (e-mail que vai receber)
        <input name="to" type="email" required placeholder="voce@suaempresa.com.br" className={inputClass} disabled={pending} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">Dados para as variáveis (contato de referência, opcional — ele não recebe nada)
        <select name="reference_id" defaultValue={defaultReferenceId} className={inputClass} disabled={pending}>
          <option value="">Dados de exemplo</option>
          {references.map((c) => <option key={c.id} value={c.id}>{c.name ?? "Sem nome"}</option>)}
        </select>
      </label>
      {state && <Notice tone={state.ok ? "ok" : "bad"}>{state.message}</Notice>}
      <button className={`${ghostButtonClass} self-start`} disabled={pending || !subject.trim() || !body.trim()}>{pending ? "Enviando…" : "Enviar teste"}</button>
    </form>
  );
}
