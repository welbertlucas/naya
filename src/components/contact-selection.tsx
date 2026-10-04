"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  EMPTY_SEL, countSelected, isSelected, pageState, selectAllMatching, snapshot, toggleOne, togglePage, type Sel, type SelectionSnapshot,
} from "@/lib/contact-selection-rules";

// Seleção múltipla de contatos. É só a infraestrutura: guarda QUAIS contatos estão marcados e oferece isso a qualquer
// ação em massa futura via `useContactSelection()` (`count`, `snapshot()`, `clear()`...). Nenhuma ação em massa existe ainda.
//
// A seleção atravessa as páginas da listagem. "Selecionar todos" (cabeçalho) vale para a página na tela; "Selecionar todos
// os N contatos" vale para o resultado inteiro (busca + filtro), mesmo o que não foi carregado: nesse modo guardamos só as
// exceções. Quando a busca ou o filtro muda, a página dá outra `key` ao provider e a seleção recomeça do zero.
type Selection = {
  count: number; // quantos contatos estão marcados, no total
  total: number; // quantos contatos o resultado atual tem (todas as páginas)
  pageSize: number; // quantos a página na tela mostra
  allMatching: boolean; // "todos do resultado" marcado
  pageAll: boolean; pageSome: boolean;
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
  togglePage: () => void;
  selectAllMatching: () => void;
  clear: () => void;
  snapshot: () => SelectionSnapshot; // para uma ação em massa: ids marcados, ou "todos do filtro menos as exceções"
};
const Ctx = createContext<Selection | null>(null);

export function ContactSelectionProvider({ pageIds, total, filter = {}, children }: { pageIds: string[]; total: number; filter?: Record<string, string>; children: ReactNode }) {
  const [sel, setSel] = useState<Sel>(EMPTY_SEL);
  const filterKey = JSON.stringify(filter);
  const value = useMemo<Selection>(() => {
    const ps = pageState(sel, pageIds);
    return {
      count: countSelected(sel, total), total, pageSize: pageIds.length, allMatching: sel.all, pageAll: ps.all, pageSome: ps.some,
      isSelected: (id) => isSelected(sel, id),
      toggle: (id) => setSel((cur) => toggleOne(cur, id)),
      togglePage: () => setSel((cur) => togglePage(cur, pageIds)),
      selectAllMatching: () => setSel(selectAllMatching()),
      clear: () => setSel(EMPTY_SEL),
      snapshot: () => snapshot(sel, JSON.parse(filterKey) as Record<string, string>),
    };
  }, [sel, pageIds, total, filterKey]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useContactSelection(): Selection {
  const v = useContext(Ctx);
  if (!v) throw new Error("useContactSelection precisa estar dentro de <ContactSelectionProvider>");
  return v;
}

const boxClass = "size-4 cursor-pointer accent-accent align-middle";

// Caixa do cabeçalho: marca/desmarca a página; fica "no meio" (indeterminada) quando só parte dela está marcada.
export function SelectAllCheckbox() {
  const s = useContactSelection();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = s.pageSome; }, [s.pageSome]);
  return (
    <input ref={ref} type="checkbox" className={boxClass} checked={s.pageAll} onChange={s.togglePage} disabled={s.pageSize === 0}
      aria-label="Selecionar todos os contatos desta página" aria-checked={s.pageSome ? "mixed" : s.pageAll} />
  );
}

export function RowCheckbox({ id, name }: { id: string; name: string }) {
  const s = useContactSelection();
  return <input type="checkbox" className={boxClass} checked={s.isSelected(id)} onChange={() => s.toggle(id)} aria-label={`Selecionar ${name}`} />;
}

const n = (x: number) => x.toLocaleString("pt-BR");

// Faixa que só aparece com algo marcado: quantos, "selecionar todos os N" (quando há mais além dos marcados) e como limpar.
// As ações em lote (etiquetas, exportar, mesclar) entram como `children` (ver contact-bulk-actions.tsx).
export function SelectionBar({ children }: { children?: ReactNode }) {
  const s = useContactSelection();
  if (s.count === 0) return null;
  return (
    <div role="status" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-accent/30 bg-accent-soft px-4 py-2 text-sm text-accent-ink">
      <span className="font-medium">{s.allMatching && s.count === s.total ? `Todos os ${n(s.total)} contatos selecionados` : `${n(s.count)} ${s.count === 1 ? "contato selecionado" : "contatos selecionados"}`}</span>
      {!s.allMatching && s.total > s.count && s.pageAll && <button type="button" onClick={s.selectAllMatching} className="text-accent hover:underline">Selecionar todos os {n(s.total)} contatos</button>}
      {children}
      <button type="button" onClick={s.clear} className="ml-auto text-muted hover:text-ink hover:underline">Limpar seleção</button>
    </div>
  );
}
