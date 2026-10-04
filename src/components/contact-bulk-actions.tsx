"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { bulkTag } from "@/app/c/[slug]/contatos/bulk-actions";
import { useContactSelection } from "@/components/contact-selection";
import { ExportContactsDialog } from "@/components/export-contacts-dialog";
import { ghostButtonClass, inputClass } from "@/components/ui";
import { normalizeTag } from "@/lib/tag-rules";

// Ações em lote da lista de Contatos (ficam na faixa de seleção): Adicionar etiqueta, Remover etiqueta, Exportar, Enviar questionário e Mais.
// Não existe envio de mensagem em massa, campanha em lote nem exclusão em lote.
export type BulkTag = { name: string; color: string };
type Props = {
  slug: string; tags: BulkTag[]; canEdit: boolean; canExport: boolean; canQuestionnaires: boolean;
  filter: Record<string, string>; filterText: string; filteredTotal: number; allTotal: number;
};

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    window.addEventListener("mousedown", h);
    return () => window.removeEventListener("mousedown", h);
  }, [open, close]);
  return ref;
}

// Lista de etiquetas com busca; ao digitar um nome que não existe, aparece "+ Criar etiqueta “x” e aplicar".
function TagMenu({ label, tags, allowCreate, busy, onPick }: { label: string; tags: BulkTag[]; allowCreate: boolean; busy: boolean; onPick: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const ref = useOutside(open, () => setOpen(false));
  const q = normalizeTag(text);
  const shown = tags.filter((t) => !q || t.name.includes(q));
  const exists = tags.some((t) => t.name === q);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={busy} className={`${ghostButtonClass} !py-1 text-sm`}>{label}</button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-64 rounded-xl border border-line bg-surface p-2 text-sm text-ink shadow-xl">
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={30} placeholder={allowCreate ? "Buscar ou criar etiqueta" : "Buscar etiqueta"} className={`${inputClass} mb-1 w-full`} />
          <ul className="max-h-52 overflow-y-auto">
            {shown.map((t) => (
              <li key={t.name}><button type="button" onClick={() => { setOpen(false); setText(""); onPick(t.name); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-ground"><span aria-hidden className="size-2.5 rounded-full" style={{ background: t.color }} />#{t.name}</button></li>
            ))}
            {!shown.length && !(allowCreate && q) && <li className="px-2 py-1.5 text-muted">Nenhuma etiqueta.</li>}
            {allowCreate && q && !exists && (
              <li><button type="button" onClick={() => { setOpen(false); setText(""); onPick(q); }} className="w-full rounded-lg px-2 py-1.5 text-left font-medium text-accent hover:bg-ground">+ Criar etiqueta “{q}” e aplicar</button></li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

export function ContactBulkActions({ slug, tags, canEdit, canExport, canQuestionnaires, filter, filterText, filteredTotal, allTotal }: Props) {
  const s = useContactSelection();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [more, setMore] = useState(false);
  const moreRef = useOutside(more, () => setMore(false));
  const snap = s.snapshot();
  const oneId = !snap.all && snap.ids.length === 1 ? snap.ids[0] : null;
  const twoIds = !snap.all && snap.ids.length === 2 ? snap.ids : null;

  const run = (tag: string, remove: boolean) => {
    setMsg(null);
    start(async () => {
      const r = await bulkTag(slug, s.snapshot(), tag, remove);
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) router.refresh(); // a seleção fica: dá para tirar a etiqueta de novo, exportar etc.
    });
  };
  const disabled = "pointer-events-none opacity-50";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canEdit && <TagMenu label="Adicionar etiqueta" tags={tags} allowCreate busy={pending} onPick={(t) => run(t, false)} />}
      {canEdit && <TagMenu label="Remover etiqueta" tags={tags} allowCreate={false} busy={pending} onPick={(t) => run(t, true)} />}
      {canExport && <button type="button" onClick={() => setExporting(true)} className={`${ghostButtonClass} !py-1 text-sm`}>Exportar</button>}
      {canQuestionnaires && (
        oneId
          ? <Link href={`/c/${slug}/contatos/${oneId}#questionarios`} className={`${ghostButtonClass} !py-1 text-sm`}>Enviar questionário</Link>
          : <span title="Selecione um único contato para enviar um questionário" aria-disabled className={`${ghostButtonClass} !py-1 text-sm ${disabled}`}>Enviar questionário</span>
      )}
      {canEdit && (
        <div ref={moreRef} className="relative">
          <button type="button" onClick={() => setMore((o) => !o)} aria-expanded={more} className={`${ghostButtonClass} !py-1 text-sm`}>Mais ▾</button>
          {more && (
            <div className="absolute left-0 top-full z-50 mt-1 w-60 rounded-xl border border-line bg-surface p-1 text-sm text-ink shadow-xl">
              {twoIds
                ? <Link href={`/c/${slug}/contatos/mesclar?a=${twoIds[0]}&b=${twoIds[1]}`} className="block rounded-lg px-3 py-2 hover:bg-ground">Mesclar os 2 contatos</Link>
                : <span className="block rounded-lg px-3 py-2 text-muted" title="Selecione exatamente 2 contatos">Mesclar contatos (selecione 2)</span>}
            </div>
          )}
        </div>
      )}
      {pending && <span className="text-xs text-muted">Aplicando…</span>}
      {msg && <span role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</span>}
      {exporting && <ExportContactsDialog slug={slug} filter={filter} filterText={filterText} filteredTotal={filteredTotal} allTotal={allTotal} selection={{ count: s.count, snapshot: s.snapshot }} onClose={() => setExporting(false)} />}
    </div>
  );
}
