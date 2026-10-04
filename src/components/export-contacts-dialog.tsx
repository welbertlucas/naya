"use client";

import { useMemo, useRef, useState } from "react";
import { Field, buttonClass, ghostButtonClass, inputClass } from "@/components/ui";
import { CONTACT_EXPORT, EXPORT_FORMATS, EXPORT_LARGE, defaultFields, groupsOf, type ExportFormat, type ExportScope } from "@/lib/export-engine";
import type { ContactSelection } from "@/lib/contact-filter";

// "Exportar contatos": escolhe o que exportar (selecionados, filtro atual ou todos, com a quantidade à vista), quais dados saem
// (CPF e aniversário vêm desmarcados), o período de chegada, o nome e o formato do arquivo. O navegador baixa o arquivo gerado no servidor.
const n = (x: number) => x.toLocaleString("pt-BR");
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export type ExportDialogProps = {
  slug: string; filter: Record<string, string>; filterText: string; filteredTotal: number; allTotal: number;
  selection?: { count: number; snapshot: () => ContactSelection } | null;
  onClose: () => void;
};

export function ExportContactsDialog({ slug, filter, filterText, filteredTotal, allTotal, selection, onClose }: ExportDialogProps) {
  const hasFilter = Object.keys(filter).length > 0;
  const [scope, setScope] = useState<ExportScope>(selection && selection.count > 0 ? "selecionados" : hasFilter ? "filtro" : "todos");
  const [fields, setFields] = useState<string[]>(defaultFields(CONTACT_EXPORT));
  const [format, setFormat] = useState<ExportFormat>("csv_excel");
  const [fileName, setFileName] = useState(`contatos-${slug}-${today()}`);
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [sure, setSure] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const payload = useRef<HTMLInputElement>(null);
  const count = scope === "selecionados" ? selection?.count ?? 0 : scope === "filtro" ? filteredTotal : allTotal;
  const large = count >= EXPORT_LARGE;
  const groups = useMemo(() => groupsOf(CONTACT_EXPORT), []);
  const sensitiveOn = CONTACT_EXPORT.fields.filter((f) => f.sensitive && fields.includes(f.key));
  const canGo = fields.length > 0 && count > 0 && (!large || sure);

  const submit = () => {
    if (!form.current || !payload.current || !canGo) return;
    payload.current.value = JSON.stringify({
      scope, fields, format, fileName, from: from || undefined, to: to || undefined,
      ...(scope === "selecionados" && selection ? { selection: selection.snapshot() } : {}), ...(scope === "filtro" ? { filter } : {}),
    });
    form.current.submit();
    setTimeout(onClose, 400);
  };
  const scopes: { key: ExportScope; label: string; count: number; show: boolean }[] = [
    { key: "selecionados", label: "Contatos selecionados", count: selection?.count ?? 0, show: !!selection && selection.count > 0 },
    { key: "filtro", label: `Contatos do filtro atual${filterText ? ` (${filterText})` : ""}`, count: filteredTotal, show: hasFilter },
    { key: "todos", label: "Todos os contatos", count: allTotal, show: true },
  ];

  return (
    <div role="dialog" aria-modal="true" aria-label="Exportar contatos" className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="my-8 w-full max-w-xl rounded-2xl border border-line bg-surface p-5 shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div><h2 className="text-lg font-semibold">Exportar contatos</h2><p className="text-sm text-muted">Gera uma planilha só com o que você escolher. Cada exportação fica registrada (quem, quando e quantos).</p></div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-xl leading-none text-muted hover:text-ink">×</button>
        </div>

        <fieldset className="mb-4 flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">O que exportar</legend>
          {scopes.filter((s) => s.show).map((s) => (
            <label key={s.key} className="flex items-center gap-2 text-sm"><input type="radio" name="escopo" checked={scope === s.key} onChange={() => { setScope(s.key); setSure(false); }} /> {s.label} <b className="ml-auto">{n(s.count)}</b></label>
          ))}
        </fieldset>

        <div className="mb-4 grid grid-cols-2 gap-3">
          <Field label="Chegou a partir de (opcional)"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass} /></Field>
          <Field label="Chegou até (opcional)"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} /></Field>
          {(from || to) && <p className="col-span-2 -mt-1 text-xs text-muted">Com período, a quantidade final pode ser menor que a mostrada acima.</p>}
        </div>

        <div className="mb-4 flex flex-col gap-3">
          <p className="text-sm font-medium">Quais dados</p>
          {groups.map((g) => (
            <div key={g.group}>
              <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{g.group}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {g.fields.map((f) => (
                  <label key={f.key} className="flex items-center gap-1.5 text-sm" title={f.hint}>
                    <input type="checkbox" checked={fields.includes(f.key)} onChange={(e) => setFields((cur) => (e.target.checked ? [...cur, f.key] : cur.filter((k) => k !== f.key)))} /> {f.label}
                    {f.sensitive && <span className="rounded bg-ground px-1 text-[10px] text-muted">dado pessoal</span>}
                  </label>
                ))}
              </div>
            </div>
          ))}
          {sensitiveOn.length > 0 && <p className="rounded-lg bg-ground p-2 text-xs text-muted">A planilha vai incluir {sensitiveOn.map((f) => f.label).join(" e ")}. Guarde o arquivo com cuidado (LGPD).</p>}
        </div>

        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Nome do arquivo"><input value={fileName} onChange={(e) => setFileName(e.target.value)} maxLength={60} className={inputClass} /></Field>
          <Field label="Formato"><select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} className={inputClass}>{EXPORT_FORMATS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></Field>
        </div>

        {large && (
          <label className="mb-4 flex items-start gap-2 rounded-lg border border-line bg-ground p-3 text-sm">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5" />
            <span>Você vai baixar dados pessoais de <b>{n(count)} pessoas</b> de uma vez. Confirmo que preciso de todos eles.</span>
          </label>
        )}

        <form ref={form} method="post" action={`/c/${slug}/exportar/contatos`}><input ref={payload} type="hidden" name="payload" /></form>
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-xs text-muted">{count > 0 ? `Até ${n(count)} ${count === 1 ? "contato" : "contatos"}, ${fields.length} ${fields.length === 1 ? "coluna" : "colunas"}` : "Nada para exportar"}</span>
          <button type="button" onClick={onClose} className={ghostButtonClass}>Cancelar</button>
          <button type="button" onClick={submit} disabled={!canGo} className={`${buttonClass} disabled:opacity-50`}>Exportar</button>
        </div>
      </div>
    </div>
  );
}

// Botão do cabeçalho de Contatos (fora da seleção): exporta o filtro atual ou todos.
export function ExportContactsButton(props: Omit<ExportDialogProps, "onClose" | "selection">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:border-accent hover:text-accent">Exportar contatos</button>
      {open && <ExportContactsDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}
