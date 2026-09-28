"use client";

import { useState, useTransition } from "react";
import { setConversationTags } from "@/app/c/[slug]/actions";

// Etiquetas do contato direto na conversa (as mesmas do Radar e das Campanhas).
export function ConversationTags({ slug, contactId, initial, suggestions, canEdit }: { slug: string; contactId: string; initial: string[]; suggestions: string[]; canEdit: boolean }) {
  const [tags, setTags] = useState(initial);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const save = (next: string[]) => {
    setError("");
    setTags(next);
    start(async () => {
      const r = await setConversationTags(slug, contactId, next);
      if (r.ok) setTags(r.tags); else { setTags(tags); setError("Não foi possível salvar a etiqueta."); }
    });
  };
  const add = () => {
    const t = text.trim().toLowerCase().slice(0, 30);
    setText("");
    if (t && !tags.includes(t)) save([...tags, t]);
  };
  const listId = `etiquetas-${contactId}`;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((t) => (
        <span key={t} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent-ink">
          #{t}
          {canEdit && <button type="button" onClick={() => save(tags.filter((x) => x !== t))} disabled={pending} aria-label={`Tirar a etiqueta ${t}`} className="hover:text-bad">×</button>}
        </span>
      ))}
      {canEdit && (
        <form onSubmit={(e) => { e.preventDefault(); add(); }} className="flex items-center">
          <input value={text} onChange={(e) => setText(e.target.value)} list={listId} maxLength={30} placeholder="+ etiqueta" aria-label="Nova etiqueta"
            className="w-28 rounded-full border border-dashed border-line bg-transparent px-2 py-0.5 text-xs focus:w-40 focus:border-accent focus:outline-none" />
          <datalist id={listId}>{suggestions.filter((s) => !tags.includes(s)).map((s) => <option key={s} value={s} />)}</datalist>
        </form>
      )}
      {!tags.length && !canEdit && <span className="text-xs text-muted">Sem etiquetas</span>}
      {error && <span className="text-xs text-bad">{error}</span>}
    </div>
  );
}
