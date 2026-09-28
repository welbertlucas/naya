"use client";

import { useActionState, useState } from "react";
import { createMcpToken, type McpState } from "@/app/c/[slug]/configuracoes/conectores/actions";
import { buttonClass, inputClass } from "@/components/ui";

// Gera o endereço do conector e mostra uma única vez, com botão de copiar (como no Motriz).
export function McpConnect({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState<McpState, FormData>(createMcpToken, null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="slug" value={slug} />
        <label className="flex flex-col gap-1 text-xs text-muted">
          Nome da conexão
          <input name="name" placeholder="Ex.: Claude da recepção" maxLength={60} className={inputClass} />
        </label>
        <button disabled={pending} className={buttonClass}>{pending ? "Gerando…" : "Gerar endereço"}</button>
      </form>
      {state?.error && <p className="text-sm text-bad">{state.error}</p>}
      {state?.url && (
        <div className="flex flex-col gap-2 rounded-lg border border-accent bg-accent-soft p-3">
          <span className="text-sm font-semibold text-accent-ink">Copie agora: este endereço não aparece de novo.</span>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-surface px-2 py-1.5 font-mono text-xs">{state.url}</code>
            <button type="button" onClick={() => navigator.clipboard.writeText(state.url!).then(() => setCopied(true), () => setCopied(false))} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm">
              {copied ? "Copiado" : "Copiar"}
            </button>
          </div>
          <span className="text-xs text-muted">Quem tiver o endereço vê e mexe na Naya com as suas permissões. Não compartilhe; se vazar, revogue abaixo.</span>
        </div>
      )}
    </div>
  );
}
