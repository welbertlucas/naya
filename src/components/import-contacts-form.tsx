"use client";

import { useRef, useState, useTransition } from "react";
import { importContacts, previewImportContacts, type ImportPreview, type ImportPreviewRow } from "@/app/c/[slug]/actions";
import { buttonClass, ghostButtonClass } from "@/components/ui";

// Importar contatos em dois passos: escolhe o arquivo → vê a prévia (o que entra, o que já existe, o que tem erro) → confirma.
// A prévia não grava nada; ao confirmar, o mesmo arquivo é lido de novo no servidor, com as mesmas regras.
const LABEL: Record<ImportPreviewRow["status"], { text: string; cls: string }> = {
  novo: { text: "Entra", cls: "bg-ok-soft text-ok" },
  revisar: { text: "Entra para conferir", cls: "bg-warn-soft text-warn" },
  repetido: { text: "Já existe (ignorada)", cls: "bg-ground text-muted" },
  erro: { text: "Erro (ignorada)", cls: "bg-bad-soft text-bad" },
};
const SHOW = 200;

export function ImportContactsForm({ slug }: { slug: string }) {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [only, setOnly] = useState<ImportPreviewRow["status"] | "todas">("todas");
  const [pending, start] = useTransition();
  const [importing, setImporting] = useState(false);

  const look = () => {
    if (!form.current?.reportValidity()) return;
    const data = new FormData(form.current);
    setPreview(null);
    start(async () => setPreview(await previewImportContacts(data)));
  };
  const reset = () => { setPreview(null); setOnly("todas"); form.current?.reset(); };
  const rows = preview?.ok ? preview.rows.filter((r) => only === "todas" || r.status === only) : [];
  const willEnter = preview?.ok ? preview.novos + preview.revisar : 0;

  return (
    <div className="flex flex-col gap-3">
      <form ref={form} action={importContacts} onSubmit={() => setImporting(true)} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="slug" value={slug} />
        <input type="file" name="arquivo" accept=".csv,text/csv" required className="text-sm" onChange={() => setPreview(null)} />
        {!preview?.ok && <button type="button" onClick={look} disabled={pending} className={`${buttonClass} disabled:opacity-50`}>{pending ? "Lendo a planilha…" : "Ver prévia"}</button>}
      </form>

      {preview && !preview.ok && <p role="alert" className="rounded-lg bg-bad-soft p-3 text-sm text-bad">{preview.message}</p>}

      {preview?.ok && (
        <div className="flex flex-col gap-3 rounded-xl border border-line p-3">
          <p className="text-sm font-medium">Prévia: {preview.total} {preview.total === 1 ? "linha lida" : "linhas lidas"}. Nada foi gravado ainda.</p>
          <div className="flex flex-wrap gap-2 text-xs">
            {([["todas", `Todas (${preview.total})`], ["novo", `Entram (${preview.novos})`], ["revisar", `Entram para conferir (${preview.revisar})`], ["repetido", `Já existem (${preview.repetidos})`], ["erro", `Com erro (${preview.erros})`]] as const).map(([k, t]) => (
              <button key={k} type="button" onClick={() => setOnly(k)} aria-pressed={only === k} className={`rounded-full border px-2.5 py-1 ${only === k ? "border-accent bg-accent-soft font-medium" : "border-line"}`}>{t}</button>
            ))}
          </div>
          {preview.truncated && <p className="text-xs text-muted">A planilha tem mais de 500 linhas: só as primeiras 500 entram nesta importação.</p>}
          <div className="max-h-80 overflow-auto rounded-lg border border-line">
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead className="sticky top-0 bg-surface text-muted"><tr><th className="px-2 py-1.5">Linha</th><th className="px-2">Nome</th><th className="px-2">Telefone</th><th className="px-2">E-mail</th><th className="px-2">Situação</th></tr></thead>
              <tbody>
                {rows.slice(0, SHOW).map((r) => (
                  <tr key={r.line} className="border-t border-line align-top">
                    <td className="px-2 py-1.5 tabular-nums">{r.line}</td><td className="px-2 py-1.5">{r.name}</td><td className="px-2 py-1.5">{r.phone ?? "—"}</td><td className="px-2 py-1.5">{r.email ?? "—"}</td>
                    <td className="px-2 py-1.5"><span className={`rounded px-1.5 py-0.5 ${LABEL[r.status].cls}`}>{LABEL[r.status].text}</span>{r.reason && <span className="mt-0.5 block text-muted">{r.reason}</span>}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={5} className="px-2 py-3 text-muted">Nenhuma linha nesta situação.</td></tr>}
              </tbody>
            </table>
          </div>
          {rows.length > SHOW && <p className="text-xs text-muted">Mostrando as primeiras {SHOW} linhas desta situação.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={willEnter === 0 || importing} onClick={() => { setImporting(true); form.current?.requestSubmit(); }} className={`${buttonClass} disabled:opacity-50`}>
              {importing ? "Importando…" : willEnter ? `Importar ${willEnter} ${willEnter === 1 ? "contato" : "contatos"}` : "Nada para importar"}
            </button>
            <button type="button" onClick={reset} disabled={importing} className={ghostButtonClass}>Escolher outro arquivo</button>
            <span className="text-xs text-muted">Linhas repetidas ou com erro são ignoradas; ninguém que já existe é alterado.</span>
          </div>
        </div>
      )}
    </div>
  );
}
