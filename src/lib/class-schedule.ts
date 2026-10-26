// Pacote B, fatia 3: a grade de aulas (dias e horários de cada modalidade). Funções PURAS (sem banco): formatam a grade em português para a tela e para a Naya, e dizem se a
// confirmação da grade está velha. Docs: docs/DESENHO_PACOTE_B_DADOS_VIVOS.md, 4.2.
export type Session = { weekday: number; start: string; end: string; instructor?: string | null };

export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // a semana da empresa começa na segunda
const DAY = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
export const dayName = (d: number) => DAY[d] ?? "";
export const dayLabel = (d: number) => { const n = DAY[d] ?? ""; return n.charAt(0).toUpperCase() + n.slice(1); };

export const STALE_DAYS = 30;

// "18:00:00" → "18h"; "07:30" → "7h30".
export const fmtTime = (t: string) => { const [h, m] = String(t).slice(0, 5).split(":"); return `${Number(h)}h${m === "00" ? "" : m}`; };
const range = (s: Session) => `${fmtTime(s.start)} às ${fmtTime(s.end)}`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}`);

const sorted = (ss: Session[]) => [...ss].sort((a, b) => WEEK_ORDER.indexOf(a.weekday) - WEEK_ORDER.indexOf(b.weekday) || a.start.localeCompare(b.start));

// Dias e horários de UMA modalidade: dias com o mesmo horário se juntam ("segunda, quarta e sexta, 18h às 19h · sábado, 9h às 10h").
export function describeSessions(sessions: Session[]): string {
  const groups = new Map<string, number[]>();
  for (const s of sorted(sessions)) { const k = range(s); groups.set(k, [...(groups.get(k) ?? []), s.weekday]); }
  return [...groups.entries()].map(([time, days]) => `${list([...new Set(days)].map(dayName))}, ${time}`).join(" · ");
}

// A semana inteira, dia a dia, para a resposta "qual a grade?": "Segunda: 7h Spinning, 18h Pilates · Terça: ...". Dia sem aula não aparece.
export function describeWeek(items: { name: string; sessions: Session[] }[]): string {
  const rows: string[] = [];
  for (const d of WEEK_ORDER) {
    const day = items.flatMap((m) => m.sessions.filter((s) => s.weekday === d).map((s) => ({ s, name: m.name }))).sort((a, b) => a.s.start.localeCompare(b.s.start));
    if (day.length) rows.push(`${dayLabel(d)}: ${day.map((x) => `${fmtTime(x.s.start)} ${x.name}`).join(", ")}`);
  }
  return rows.join("\n");
}

// A confirmação está velha se nunca foi feita ou passou de STALE_DAYS. A Naya diz "confirme na recepção" nesse caso.
export function isStale(confirmedAt: string | null | undefined, now: Date = new Date(), days = STALE_DAYS): boolean {
  if (!confirmedAt) return true;
  const t = Date.parse(confirmedAt);
  return !Number.isFinite(t) || now.getTime() - t > days * 86400000;
}
export const daysSince = (iso: string, now: Date = new Date()) => Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 86400000));
export const STALE_NOTE = "Os horários podem mudar: confirme na recepção antes de ir.";

// Valida a entrada da tela: "HH:MM" e fim depois do início.
export function parseTimes(start: string, end: string): { ok: true; start: string; end: string } | { ok: false; error: string } {
  const re = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!re.test(start) || !re.test(end)) return { ok: false, error: "Informe o início e o fim da aula." };
  if (end <= start) return { ok: false, error: "O fim da aula precisa ser depois do início." };
  return { ok: true, start, end };
}
