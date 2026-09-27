// "Peça para a Naya": entende pedidos comuns em português, sem IA (sem custo).
// Aqui só a leitura do texto (testada); a execução fica em lib/assistant.ts.

export const clean = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const WEEK = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
const pad = (n: number) => String(n).padStart(2, "0");

// Dia citado no pedido (hoje, amanhã, depois de amanhã, dia da semana, 12/10, "dia 12"), em AAAA-MM-DD de São Paulo.
export function parseDay(text: string, today: string): string | null {
  const t = clean(text);
  const add = (n: number) => new Date(Date.parse(`${today}T12:00:00-03:00`) + n * 86400000).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  if (/depois de amanha/.test(t)) return add(2);
  if (/\bamanha\b/.test(t)) return add(1);
  if (/\bhoje\b/.test(t)) return today;
  const dm = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (dm) {
    const y = dm[3] ? (dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3])) : Number(today.slice(0, 4));
    let iso = `${y}-${pad(Number(dm[2]))}-${pad(Number(dm[1]))}`;
    if (!dm[3] && iso < today) iso = `${y + 1}-${iso.slice(5)}`;
    return iso;
  }
  const dia = t.match(/\bdia (\d{1,2})\b/);
  if (dia) {
    const [y, m] = today.split("-").map(Number);
    let iso = `${y}-${pad(m)}-${pad(Number(dia[1]))}`;
    if (iso < today) iso = m === 12 ? `${y + 1}-01-${pad(Number(dia[1]))}` : `${y}-${pad(m + 1)}-${pad(Number(dia[1]))}`;
    return iso;
  }
  const w = WEEK.findIndex((d) => new RegExp(`\\b${d}(-feira)?\\b`).test(t));
  if (w >= 0) {
    const now = new Date(`${today}T12:00:00-03:00`).getDay();
    return add(((w - now + 7) % 7) || 7);
  }
  return null;
}

// Hora citada ("às 14h", "14:30", "as 9", "15h30").
export function parseTime(text: string): string | null {
  const t = clean(text);
  const m = t.match(/\b(?:as |a )?(\d{1,2})(?::(\d{2})|h(\d{2})?)\b/) ?? t.match(/\bas (\d{1,2})\b/);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2] ?? m[3] ?? 0);
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : null;
}

export type Intent =
  | { kind: "agenda"; day: string }
  | { kind: "livres"; day: string; time: string | null }
  | { kind: "espera" }
  | { kind: "faltas" }
  | { kind: "aniversarios" }
  | { kind: "resumo"; period: "hoje" | "7d" | "30d" }
  | { kind: "agendar"; day: string | null; time: string | null; text: string }
  | { kind: "desmarcar"; day: string | null; text: string }
  | { kind: "relatorio"; model: string }
  | { kind: "abrir"; target: string }
  | { kind: "pergunta"; text: string };

const OPEN: [RegExp, string][] = [
  [/\bagenda\b/, "agenda"], [/\bconversa/, "conversas"], [/\bradar|crm|pipeline\b/, "radar"], [/\bcontato|cliente/, "contatos"],
  [/\bsatisfacao|nps\b/, "nps"], [/\bcerebro\b/, "cerebro"], [/\bcampanha|indicac|arte|legenda/, "campanhas"], [/\brelatorio/, "relatorios"],
  [/\bconfigurac/, "configuracoes"], [/\bpainel de atendimento|atendimento\b/, "atendimento"],
];

export function parseIntent(text: string, today: string): Intent {
  const t = clean(text);
  const day = parseDay(t, today);
  if (/^(abr[ae]|abrir|ir para|ver o menu|mostra[r]? o menu)\b/.test(t)) {
    const hit = OPEN.find(([re]) => re.test(t));
    if (hit) return { kind: "abrir", target: hit[1] };
  }
  if (/\b(agend[ae]r?|marc[ae]r?)\b/.test(t) && !/\bagenda de\b/.test(t) && /\b(com|as|para)\b/.test(t) && parseTime(t)) return { kind: "agendar", day, time: parseTime(t), text };
  if (/\b(desmarc|cancel)/.test(t)) return { kind: "desmarcar", day, text };
  if (/\b(livre|disponiv|vago|vaga)/.test(t)) return { kind: "livres", day: day ?? today, time: parseTime(t) };
  if (/\b(esper|sem resposta|aguardando)/.test(t)) return { kind: "espera" };
  if (/\bfalt(ou|aram|as)\b/.test(t)) return { kind: "faltas" };
  if (/\baniversari/.test(t)) return { kind: "aniversarios" };
  if (/\brelatorio|apresentacao\b/.test(t)) return { kind: "relatorio", model: /marketing|anuncio/.test(t) ? "marketing" : /atendimento|ia\b/.test(t) ? "atendimento" : /complet/.test(t) ? "completo" : "dono" };
  if (/\b(resumo|como (foi|esta|estamos)|numeros)\b/.test(t)) return { kind: "resumo", period: /\bmes\b|30/.test(t) ? "30d" : /semana|7/.test(t) ? "7d" : "hoje" };
  if (/\bagenda\b/.test(t) || /\bquem (vem|tem horario)\b/.test(t)) return { kind: "agenda", day: day ?? today };
  return { kind: "pergunta", text };
}

// Nome do contato dentro do pedido: o que vem depois de "agende/marque/desmarque (a|o)" até a data, a hora ou o "com".
export function contactName(text: string) {
  const t = clean(text);
  const m = t.match(/\b(?:agend\w*|marc\w*|marqu\w*|desmarc\w*|desmarqu\w*|cancel\w*)\s+(?:(?:a|o|para a|para o|pra)\s+)?(.+?)(?=\s+(?:hoje|amanha|depois|dia|na|no|nesta|neste|segunda|terca|quarta|quinta|sexta|sabado|domingo|as|a|com|para|\d)\b|$)/);
  return m?.[1]?.trim() ?? null;
}
