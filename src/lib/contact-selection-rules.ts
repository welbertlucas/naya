// Regras da seleção de contatos (sem React, testáveis). A seleção tem dois modos:
//  - "ids": `set` guarda os contatos marcados (podem estar em páginas diferentes);
//  - "all": TODOS os contatos do resultado atual (busca + filtro) estão marcados, e `set` guarda as EXCEÇÕES (desmarcados).
// Assim "selecionar todos os 12.458" não precisa carregar 12.458 ids no navegador.
export type Sel = { all: boolean; set: ReadonlySet<string> };
export const EMPTY_SEL: Sel = { all: false, set: new Set() };

export const isSelected = (s: Sel, id: string) => (s.all ? !s.set.has(id) : s.set.has(id));
export const countSelected = (s: Sel, total: number) => (s.all ? Math.max(0, total - s.set.size) : s.set.size);

export function toggleOne(s: Sel, id: string): Sel {
  const set = new Set(s.set);
  if (!set.delete(id)) set.add(id);
  return { all: s.all, set };
}

// Estado da caixa do cabeçalho: vale para os contatos da página que está na tela.
export function pageState(s: Sel, pageIds: string[]): { all: boolean; some: boolean } {
  const n = pageIds.filter((id) => isSelected(s, id)).length;
  return { all: pageIds.length > 0 && n === pageIds.length, some: n > 0 && n < pageIds.length };
}

// Caixa do cabeçalho: se a página inteira está marcada, desmarca a página; senão, marca a página inteira.
export function togglePage(s: Sel, pageIds: string[]): Sel {
  const pageAll = pageState(s, pageIds).all;
  const set = new Set(s.set);
  for (const id of pageIds) {
    const shouldBeSelected = !pageAll;
    // modo "ids": marcado = no conjunto; modo "all": marcado = fora do conjunto (exceções)
    if (s.all ? shouldBeSelected : !shouldBeSelected) set.delete(id); else set.add(id);
  }
  return { all: s.all, set };
}

export const selectAllMatching = (): Sel => ({ all: true, set: new Set() });

// O que uma ação em massa futura recebe: ou os ids marcados, ou "todos do filtro, menos estes".
export type SelectionSnapshot = { all: false; ids: string[] } | { all: true; excluded: string[]; filter: Record<string, string> };
export const snapshot = (s: Sel, filter: Record<string, string>): SelectionSnapshot =>
  s.all ? { all: true, excluded: [...s.set], filter } : { all: false, ids: [...s.set] };
