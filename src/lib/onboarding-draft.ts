// Onboarding Inteligente, Pacote A: quando um salvamento é recusado ou parcial (conflito, descarte de proposta não confirmado, resposta curta), a tela recarrega e o texto digitado se perderia.
// O navegador guarda o que a pessoa digitou (sessionStorage, só nesta aba) e, na volta, esta função diz o que fazer com cada campo: devolver o texto ao campo (nada mais mudou) ou mostrá-lo
// ao lado, sem trocar o texto atual (conflito: a resposta mudou no servidor, e a pessoa escolhe se usa a sua versão). Função pura: quem mexe na tela é o componente de cliente.
export type DraftPlan = { restore: Record<string, string>; beside: Record<string, string> };

export function planDraft(stored: Record<string, string>, current: Record<string, string>, conflicts: string[]): DraftPlan {
  const out: DraftPlan = { restore: {}, beside: {} };
  for (const [id, text] of Object.entries(stored)) {
    if (!(id in current) || typeof text !== "string" || !text.trim()) continue; // campo que não existe mais na página, ou rascunho vazio: ignora
    if (text === current[id]) continue; // já está igual ao que o servidor tem (foi salvo): nada a recuperar
    if (conflicts.includes(id)) out.beside[id] = text;
    else out.restore[id] = text;
  }
  return out;
}

// Lê o que o navegador guardou com desconfiança: só objeto de texto, com tamanho limitado.
export function parseDraft(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const x = JSON.parse(raw) as unknown;
    if (!x || typeof x !== "object" || Array.isArray(x)) return {};
    return Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([k, v]) => /^[A-Za-z0-9_]{1,24}$/.test(k) && typeof v === "string").map(([k, v]) => [k, (v as string).slice(0, 3000)]));
  } catch {
    return {};
  }
}
