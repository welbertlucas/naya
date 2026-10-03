"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

// Seleção múltipla de contatos. É só a infraestrutura: guarda QUAIS contatos estão marcados e oferece isso a qualquer
// ação em massa futura via `useContactSelection()` (selected, count, clear...). Nenhuma ação em massa existe ainda.
//
// "Selecionar todos" vale para os contatos que a listagem mostra agora (os `ids` que a página entrega, já com busca e
// filtro aplicados). Quando a listagem muda (outra busca, outro filtro, nova página), a seleção perde os contatos que
// saíram da tela: nunca sobra marcado alguém que a pessoa não está vendo.
type Selection = {
  selected: ReadonlySet<string>;
  count: number;
  total: number;
  allSelected: boolean;
  someSelected: boolean;
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
  toggleAll: () => void;
  clear: () => void;
};
const Ctx = createContext<Selection | null>(null);

export function ContactSelectionProvider({ ids, children }: { ids: string[]; children: ReactNode }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const key = ids.join(",");
  // Mantém só quem ainda está na listagem (a chave muda quando a lista muda).
  useEffect(() => {
    const visible = new Set(key ? key.split(",") : []);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected((cur) => {
      const kept = [...cur].filter((id) => visible.has(id));
      return kept.length === cur.size ? cur : new Set(kept);
    });
  }, [key]);

  const toggle = useCallback((id: string) => setSelected((cur) => { const n = new Set(cur); if (!n.delete(id)) n.add(id); return n; }), []);
  const toggleAll = useCallback(() => setSelected((cur) => (cur.size >= ids.length && ids.length > 0 ? new Set() : new Set(ids))), [ids]);
  const clear = useCallback(() => setSelected(new Set()), []);

  const value = useMemo<Selection>(() => ({
    selected, count: selected.size, total: ids.length,
    allSelected: ids.length > 0 && selected.size === ids.length,
    someSelected: selected.size > 0 && selected.size < ids.length,
    isSelected: (id) => selected.has(id), toggle, toggleAll, clear,
  }), [selected, ids, toggle, toggleAll, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useContactSelection(): Selection {
  const v = useContext(Ctx);
  if (!v) throw new Error("useContactSelection precisa estar dentro de <ContactSelectionProvider>");
  return v;
}

const boxClass = "size-4 cursor-pointer accent-accent align-middle";

// Caixa do cabeçalho: marca/desmarca todos; fica "no meio" (indeterminada) quando só parte está marcada.
export function SelectAllCheckbox() {
  const s = useContactSelection();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = s.someSelected; }, [s.someSelected]);
  return (
    <input ref={ref} type="checkbox" className={boxClass} checked={s.allSelected} onChange={s.toggleAll} disabled={s.total === 0}
      aria-label="Selecionar todos os contatos" aria-checked={s.someSelected ? "mixed" : s.allSelected} />
  );
}

export function RowCheckbox({ id, name }: { id: string; name: string }) {
  const s = useContactSelection();
  return <input type="checkbox" className={boxClass} checked={s.isSelected(id)} onChange={() => s.toggle(id)} aria-label={`Selecionar ${name}`} />;
}

// Faixa que só aparece com algo marcado: quantos, e como limpar. Ações em massa futuras entram aqui ao lado.
export function SelectionBar() {
  const s = useContactSelection();
  if (s.count === 0) return null;
  return (
    <div role="status" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft px-4 py-2 text-sm text-accent-ink">
      <span className="font-medium">{s.count} {s.count === 1 ? "contato selecionado" : "contatos selecionados"}</span>
      {!s.allSelected && <button type="button" onClick={s.toggleAll} className="text-accent hover:underline">Selecionar todos ({s.total})</button>}
      <button type="button" onClick={s.clear} className="ml-auto text-muted hover:text-ink hover:underline">Limpar seleção</button>
    </div>
  );
}
