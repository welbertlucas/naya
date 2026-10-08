"use client";

import { useState, useTransition } from "react";
import { inputClass } from "@/components/ui";

// Exclusão de contato (LGPD): só habilita o botão depois de digitar EXCLUIR. Em caso de sucesso a ação redireciona para a lista de contatos.
export function DeleteContactForm({ action }: { action: (confirmation: string) => Promise<{ ok: false; message: string }> }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ready = text.trim().toUpperCase() === "EXCLUIR";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        setError(null);
        start(async () => {
          const r = await action(text);
          if (r && !r.ok) setError(r.message);
        });
      }}
      className="flex flex-col gap-3"
    >
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted">Para confirmar, digite <b className="text-ink">EXCLUIR</b></span>
        <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" className={`${inputClass} max-w-xs`} />
      </label>
      <div className="flex items-center gap-3">
        <button disabled={!ready || pending} className="rounded-lg bg-bad px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40">
          {pending ? "Excluindo…" : "Excluir contato"}
        </button>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      </div>
    </form>
  );
}
