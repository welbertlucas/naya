// Horários por dia da semana, janela de agendamento e datas especiais. Funções puras (servidor e navegador).
//
// Duas camadas por dia:
//  - funcionamento (open/close): quando a empresa está aberta;
//  - janela de agendamento (bookFrom/bookUntil): quando se aceita marcar horário (igual ao funcionamento se não for definida).
// Ordem de decisão para uma data: data especial > horário da semana (se a empresa usa horários por dia) > horário único.
// Sem nenhum horário por dia cadastrado, vale o horário único de client_settings, como sempre valeu.

const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const hhmm = (t: string) => String(t).slice(0, 5);
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

export type WeeklyRow = { weekday: number; isOpen: boolean; open: string; close: string; bookFrom: string | null; bookUntil: string | null };
export type ExceptionRow = { day: string; kind: "fechado" | "horario_especial"; label: string | null; open: string | null; close: string | null; bookFrom: string | null; bookUntil: string | null };
export type Schedule = {
  /** Horário único (client_settings): vale quando a empresa não usa horários por dia. */
  uniform: { days: number[]; open: string; close: string };
  weekly: WeeklyRow[];
  exceptions: ExceptionRow[];
};

export type DayRule = {
  /** A empresa funciona nesse dia. */
  isOpen: boolean;
  open: string;
  close: string;
  /** Aceita marcar horário nesse dia (aberta e com janela válida). */
  bookable: boolean;
  bookFrom: string;
  bookUntil: string;
  source: "padrao" | "semana" | "data_especial";
  /** Por que não funciona/agenda: dia da semana sem atendimento ou data marcada como fechada. */
  closedReason: "dia_sem_atendimento" | "data_fechada" | null;
  label: string | null;
};

const CLOSED: Omit<DayRule, "source" | "closedReason" | "label"> = { isOpen: false, open: "00:00", close: "00:00", bookable: false, bookFrom: "00:00", bookUntil: "00:00" };

function openRule(open: string, close: string, bookFrom: string | null, bookUntil: string | null, source: DayRule["source"], label: string | null): DayRule {
  const o = hhmm(open), c = hhmm(close);
  const f = bookFrom ? hhmm(bookFrom) : o, u = bookUntil ? hhmm(bookUntil) : c;
  return { isOpen: true, open: o, close: c, bookable: minutes(u) > minutes(f), bookFrom: f, bookUntil: u, source, closedReason: null, label };
}

export function ruleFor(s: Schedule, day: string): DayRule {
  const ex = s.exceptions.find((e) => e.day === day);
  if (ex) {
    if (ex.kind === "fechado" || !ex.open || !ex.close) return { ...CLOSED, source: "data_especial", closedReason: "data_fechada", label: ex.label };
    return openRule(ex.open, ex.close, ex.bookFrom, ex.bookUntil, "data_especial", ex.label);
  }
  const weekday = weekdayOf(day);
  if (s.weekly.length > 0) {
    const row = s.weekly.find((r) => r.weekday === weekday);
    if (!row || !row.isOpen) return { ...CLOSED, source: "semana", closedReason: "dia_sem_atendimento", label: null };
    return openRule(row.open, row.close, row.bookFrom, row.bookUntil, "semana", null);
  }
  if (!s.uniform.days.includes(weekday)) return { ...CLOSED, source: "padrao", closedReason: "dia_sem_atendimento", label: null };
  return openRule(s.uniform.open, s.uniform.close, null, null, "padrao", null);
}

/** Horário único como Schedule (sem horários por dia nem datas especiais). */
export const uniformSchedule = (days: number[], open: string, close: string): Schedule => ({ uniform: { days, open, close }, weekly: [], exceptions: [] });

/** Regra de cada dia da semana (0 a 6), sem olhar datas especiais. */
export function weekRules(s: Schedule): DayRule[] {
  // 2024-01-07 foi domingo: serve só para reaproveitar ruleFor por dia da semana.
  return Array.from({ length: 7 }, (_, i) => ruleFor({ ...s, exceptions: [] }, `2024-01-${String(7 + i).padStart(2, "0")}`));
}

/** "Seg a Sex, 09:00 às 18:00 · Sáb, 09:00 às 13:00": junta dias seguidos com o mesmo horário de agendamento. */
export function describeWeek(s: Schedule): string {
  const rules = weekRules(s);
  const groups: { from: number; to: number; text: string }[] = [];
  rules.forEach((r, i) => {
    if (!r.bookable) return;
    const text = `${r.bookFrom} às ${r.bookUntil}`;
    const last = groups[groups.length - 1];
    if (last && last.to === i - 1 && last.text === text) last.to = i;
    else groups.push({ from: i, to: i, text });
  });
  return groups.map((g) => `${g.to - g.from >= 2 ? `${WEEK[g.from]} a ${WEEK[g.to]}` : g.from === g.to ? WEEK[g.from] : `${WEEK[g.from]}, ${WEEK[g.to]}`}, ${g.text}`).join(" · ");
}

const WEEK_FULL = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const hm = (t: string) => { const [h, m] = hhmm(t).split(":"); return `${Number(h)}h${m === "00" ? "" : m}`; };
const dayName = (i: number) => (i >= 1 && i <= 5 ? `${WEEK_FULL[i]}-feira` : WEEK_FULL[i]);
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/**
 * Horário de FUNCIONAMENTO em português corrido, para a Naya responder ("Segunda a sexta, 6h às 22h · Sábado, 8h às 14h · Domingo, fechado") e para a tela mostrar o que ela vai dizer.
 * Só descreve o que a empresa cadastrou nos horários por dia: sem eles devolve null, porque o horário único é um padrão que ninguém confirmou e a Naya não afirma o que não foi informado.
 * Datas especiais dos próximos `horizon` dias entram no fim ("Em 12/11 (feriado): fechado").
 */
export function describeOpening(s: Schedule, opts: { today?: string; horizon?: number } = {}): string | null {
  if (s.weekly.length === 0) return null;
  const order = [1, 2, 3, 4, 5, 6, 0]; // a semana da empresa começa na segunda
  const rules = weekRules(s);
  const label = (r: DayRule) => (r.isOpen ? `${hm(r.open)} às ${hm(r.close)}` : "fechado");
  const groups: { days: number[]; text: string }[] = [];
  for (const d of order) {
    const text = label(rules[d]);
    const last = groups[groups.length - 1];
    if (last && last.text === text) last.days.push(d);
    else groups.push({ days: [d], text });
  }
  const names = (days: number[]) => (days.length === 1 ? cap(dayName(days[0])) : days.length === 2 ? `${cap(WEEK_FULL[days[0]])} e ${WEEK_FULL[days[1]]}` : `${cap(WEEK_FULL[days[0]])} a ${WEEK_FULL[days[days.length - 1]]}`);
  const parts = groups.map((g) => `${names(g.days)}, ${g.text}`);
  if (opts.today) {
    const horizon = opts.horizon ?? 14;
    const end = new Date(`${opts.today}T12:00:00Z`).getTime() + horizon * 86400000;
    const upcoming = s.exceptions.filter((e) => e.day >= opts.today! && new Date(`${e.day}T12:00:00Z`).getTime() <= end).sort((a, b) => a.day.localeCompare(b.day));
    for (const e of upcoming) {
      const r = ruleFor(s, e.day);
      parts.push(`Em ${e.day.slice(8)}/${e.day.slice(5, 7)}${e.label ? ` (${e.label.toLowerCase()})` : ""}: ${r.isOpen ? `${hm(r.open)} às ${hm(r.close)}` : "fechado"}`);
    }
  }
  return parts.join(" · ");
}

/** Resumo do funcionamento para client_settings (que lembretes, confirmações e o relatório "fora do horário" continuam lendo). */
export function businessSummary(weekly: WeeklyRow[]): { days: number[]; open: string; close: string } | null {
  const open = weekly.filter((r) => r.isOpen);
  if (!open.length) return null;
  const min = (a: string, b: string) => (minutes(a) <= minutes(b) ? a : b);
  const max = (a: string, b: string) => (minutes(a) >= minutes(b) ? a : b);
  return {
    days: open.map((r) => r.weekday).sort((a, b) => a - b),
    open: hhmm(open.map((r) => r.open).reduce(min)),
    close: hhmm(open.map((r) => r.close).reduce(max)),
  };
}

// ---- Aviso de horário digitado ---------------------------------------------------------------------------

/** Aviso (nunca bloqueio) para um horário digitado à mão: fora do funcionamento, fora da janela de agendamento ou data fechada. */
export function outsideRule(rule: DayRule, day: string, time: string, durationMin: number | null): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const date = `${day.slice(8)}/${day.slice(5, 7)}`;
  if (rule.closedReason === "data_fechada") return `A empresa está fechada em ${date}${rule.label ? ` (${rule.label})` : ""}.`;
  if (!rule.isOpen) return `A empresa não atende nesse dia da semana (${["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"][weekdayOf(day)]}).`;
  const at = minutes(time);
  if (at < minutes(rule.open) || at >= minutes(rule.close)) return `${time} está fora do expediente (${rule.open} às ${rule.close}).`;
  if (at < minutes(rule.bookFrom) || at >= minutes(rule.bookUntil)) return `${time} está dentro do funcionamento, mas fora do horário de agendamento (${rule.bookFrom} às ${rule.bookUntil}).`;
  if (durationMin && at + durationMin > minutes(rule.bookUntil)) return `Com ${durationMin} min de duração, esse horário termina depois do fim do agendamento (${rule.bookUntil}).`;
  return null;
}

// ---- Feriados nacionais (sugestão; só vira data fechada se a pessoa confirmar) ---------------------------

// Páscoa pelo algoritmo de Meeus/Jones/Butcher (calendário gregoriano).
function easter(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), dayOfMonth = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, dayOfMonth));
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: Date, days: number) => new Date(d.getTime() + days * 86400000);

export type Holiday = { day: string; label: string; /** Ponto facultativo: muita empresa abre; não vem marcado. */ optional: boolean };

/** Feriados nacionais do ano e pontos facultativos. Estaduais e municipais a empresa cadastra à mão. */
export function nationalHolidays(year: number): Holiday[] {
  const e = easter(year);
  const fixed: [string, string][] = [
    ["01-01", "Confraternização Universal"], ["04-21", "Tiradentes"], ["05-01", "Dia do Trabalho"], ["09-07", "Independência do Brasil"],
    ["10-12", "Nossa Senhora Aparecida"], ["11-02", "Finados"], ["11-15", "Proclamação da República"], ["11-20", "Consciência Negra"], ["12-25", "Natal"],
  ];
  return [
    ...fixed.map(([md, label]) => ({ day: `${year}-${md}`, label, optional: false })),
    { day: iso(plus(e, -2)), label: "Sexta-feira Santa", optional: false },
    { day: iso(plus(e, -48)), label: "Carnaval (segunda, ponto facultativo)", optional: true },
    { day: iso(plus(e, -47)), label: "Carnaval (terça, ponto facultativo)", optional: true },
    { day: iso(plus(e, 60)), label: "Corpus Christi (ponto facultativo)", optional: true },
  ].sort((a, b) => a.day.localeCompare(b.day));
}

// ---- Validação dos formulários (a tela só envia; quem confere é o servidor) -------------------------------

const DAY_NAME = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

// Janela de agendamento opcional dentro do funcionamento: as duas vazias (= igual ao funcionamento) ou as duas válidas.
function windowOf(open: string, close: string, from: string, until: string, who: string): { bookFrom: string | null; bookUntil: string | null } | { error: string } {
  if (!from && !until) return { bookFrom: null, bookUntil: null };
  if (!validTime(from) || !validTime(until)) return { error: `${who}: preencha o início e o fim do horário de agendamento (ou deixe os dois vazios).` };
  if (minutes(until) <= minutes(from)) return { error: `${who}: o fim do agendamento precisa ser depois do início.` };
  if (minutes(from) < minutes(open) || minutes(until) > minutes(close)) return { error: `${who}: o horário de agendamento precisa ficar dentro do horário de funcionamento (${open} às ${close}).` };
  return { bookFrom: from, bookUntil: until };
}

/** Campos open_N (marcado), from_N, to_N, bfrom_N, buntil_N para N de 0 a 6. Exige ao menos um dia aberto. */
export function parseWeeklyForm(get: (key: string) => string): { rows: WeeklyRow[] } | { error: string } {
  const rows: WeeklyRow[] = [];
  for (let i = 0; i < 7; i++) {
    if (get(`open_${i}`) !== "on") { rows.push({ weekday: i, isOpen: false, open: "09:00", close: "18:00", bookFrom: null, bookUntil: null }); continue; }
    const open = get(`from_${i}`), close = get(`to_${i}`);
    if (!validTime(open) || !validTime(close)) return { error: `${DAY_NAME[i]}: informe a abertura e o fechamento.` };
    if (minutes(close) <= minutes(open)) return { error: `${DAY_NAME[i]}: o fechamento precisa ser depois da abertura.` };
    const w = windowOf(open, close, get(`bfrom_${i}`), get(`buntil_${i}`), DAY_NAME[i]);
    if ("error" in w) return w;
    rows.push({ weekday: i, isOpen: true, open, close, ...w });
  }
  if (!rows.some((r) => r.isOpen)) return { error: "Abra ao menos um dia da semana. Para voltar ao horário único, use “Voltar ao horário padrão”." };
  return { rows };
}

/** Campos day, kind (fechado | horario_especial), label, from, to, bfrom, buntil. */
export function parseExceptionForm(get: (key: string) => string): { row: ExceptionRow } | { error: string } {
  const day = get("day");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T12:00:00Z`)) || new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) !== day) return { error: "Informe uma data válida." };
  const kind = get("kind");
  if (kind !== "fechado" && kind !== "horario_especial") return { error: "Escolha se a empresa fecha ou tem horário especial nessa data." };
  const label = get("label").trim().slice(0, 80) || null;
  if (kind === "fechado") return { row: { day, kind, label, open: null, close: null, bookFrom: null, bookUntil: null } };
  const open = get("from"), close = get("to");
  if (!validTime(open) || !validTime(close)) return { error: "Informe a abertura e o fechamento do horário especial." };
  if (minutes(close) <= minutes(open)) return { error: "O fechamento precisa ser depois da abertura." };
  const w = windowOf(open, close, get("bfrom"), get("buntil"), "Horário especial");
  if ("error" in w) return w;
  return { row: { day, kind, label, open, close, ...w } };
}
