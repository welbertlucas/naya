"use client";

import { useActionState, useState } from "react";
import { createIntegration, type KeyState, rotateKey } from "@/app/c/[slug]/configuracoes/integracoes/actions";
import { buttonClass, ghostButtonClass, inputClass } from "@/components/ui";

// A chave da integração aparece UMA vez, na resposta de quem criou ou trocou, só no navegador dele (nunca na URL). Depois, só o endereço fica visível.
function KeyBox({ state }: { state: KeyState }) {
  const [copied, setCopied] = useState<string>("");
  if (!state) return null;
  const copy = async (what: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(what); } catch { setCopied(""); } };
  return (
    <div role="status" className={`flex flex-col gap-3 rounded-lg p-3 text-sm ${state.ok ? "bg-ok-soft" : "bg-bad-soft"}`}>
      <p>{state.message}</p>
      {state.ok && state.key && (
        <>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted">Endereço (cole no sistema do cliente)</span>
            <div className="flex flex-wrap items-center gap-2"><code className="break-all rounded bg-surface px-2 py-1 text-xs">{state.url}</code><button type="button" className={ghostButtonClass} onClick={() => copy("url", state.url ?? "")}>{copied === "url" ? "Copiado" : "Copiar"}</button></div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted">Chave de assinatura (só aparece agora)</span>
            <div className="flex flex-wrap items-center gap-2"><code className="break-all rounded bg-surface px-2 py-1 text-xs">{state.key}</code><button type="button" className={ghostButtonClass} onClick={() => copy("key", state.key ?? "")}>{copied === "key" ? "Copiada" : "Copiar"}</button></div>
          </div>
        </>
      )}
    </div>
  );
}

export function CreateIntegration({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState(createIntegration, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="slug" value={slug} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs text-muted">Nome da integração
          <input name="name" required minLength={2} maxLength={80} placeholder="Ex.: Sistema de gestão" className={inputClass} />
        </label>
        <button className={buttonClass} disabled={pending}>{pending ? "Criando…" : "Criar integração"}</button>
      </div>
      <KeyBox state={state} />
    </form>
  );
}

export function RotateKey({ slug, id }: { slug: string; id: string }) {
  const [state, action, pending] = useActionState(rotateKey, null);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={id} />
      <div><button className={ghostButtonClass} disabled={pending}>{pending ? "Trocando…" : "Trocar a chave"}</button><span className="ml-2 text-xs text-muted">A chave antiga para de valer na hora.</span></div>
      <KeyBox state={state} />
    </form>
  );
}
