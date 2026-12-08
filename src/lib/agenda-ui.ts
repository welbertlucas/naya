// Regras de apresentação da Agenda (sem banco, sem servidor): prontidão da configuração, motivo de não haver
// horário, aviso de horário fora do expediente e busca de contato. Funções puras para valer no servidor e no
// navegador, e para serem testadas sem montar tela. Não decidem disponibilidade: isso continua em lib/booking.ts.

import { describeWeek, ruleFor, uniformSchedule, weekRules, type ExceptionRow, type Schedule, type WeeklyRow } from "@/lib/schedule-rules";

const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const WEEK_LONG = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const hhmm = (t: string) => String(t).slice(0, 5);
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, "0");
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);

// "Seg a Sex" quando os dias são seguidos; senão a lista ("Seg, Qua, Sex").
export function formatDays(days: number[]): string {
  const d = [...new Set(days)].filter((n) => n >= 0 && n <= 6).sort((a, b) => a - b);
  if (!d.length) return "";
  if (d.length >= 3 && d[d.length - 1] - d[0] === d.length - 1) return `${WEEK[d[0]]} a ${WEEK[d[d.length - 1]]}`;
  return d.map((n) => WEEK[n]).join(", ");
}

// ---- Dias padrão ------------------------------------------------------------------------------------------

// Padrão da empresa quando nada foi escolhido: segunda a sábado (é o default da coluna booking_days no banco).
// Leitura (booking.ts), gravação (saveService) e o texto da tela usam esta mesma lista.
export const DEFAULT_BOOKING_DAYS = [1, 2, 3, 4, 5, 6];

// Dias vindos do formulário: só 0 a 6, sem repetir, em ordem. Nenhum dia válido = o padrão acima.
export function normalizeBookingDays(raw: number[]): number[] {
  const days = [...new Set(raw.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  return days.length ? days : [...DEFAULT_BOOKING_DAYS];
}

// ---- Agenda pronta? -------------------------------------------------------------------------------------

export type ReadinessInput = {
  settings: { days: number[]; open: string; close: string; bookingEnabled: boolean; needsApproval: boolean; /** Horários por dia (vazio = vale o horário único). */ weekly?: WeeklyRow[] } | null;
  /** Serviços ativos e agendáveis. `durationMin` vazio vale 60, como na página pública. */
  offerings: { id: string; name?: string; durationMin: number | null }[];
  /** Profissionais ativos. */
  professionals: { id: string }[];
  /** Vínculos serviço ↔ profissional. Serviço sem vínculo nenhum é feito por qualquer profissional. */
  links: { professional_id: string; offering_id: string }[];
  /** Feriados e datas especiais de hoje em diante (só para a tela de marcar horário; não entram na prontidão). */
  exceptions?: ExceptionRow[];
};

export type ReadinessItem = {
  key: "horario" | "servico" | "profissional" | "combinacao";
  ok: boolean;
  title: string;
  /** O que está certo (quando ok) ou o que falta e como resolver (quando não). */
  detail: string;
  /** Aba de Configurações com a solução. */
  fix: "atendimento" | "cadastros";
  action: string;
};

/** Serviço que, sozinho, não consegue receber agendamento. Não bloqueia a Agenda se outro serviço estiver válido. */
export type ServiceAlert = { offeringId: string; name: string; kind: "sem_profissional" | "maior_que_expediente"; message: string };

export type Readiness = {
  ready: boolean;
  items: ReadinessItem[];
  /** Avisos por serviço (só quando já dá para saber o expediente e há profissional). */
  alerts: ServiceAlert[];
  /** Agendamento online (página pública e agendamento pelo chat): escolha à parte, não entra em `ready`. */
  online: { enabled: boolean; needsApproval: boolean };
};

const DEFAULT_DURATION = 60;

// Confere só o que dá para saber pelos cadastros. Não promete horário livre: isso depende também do que já está marcado.
// Pronta = horário válido + ao menos UMA combinação válida: serviço ativo e agendável, com profissional ativo habilitado
// (sem vínculo = qualquer um) e que cabe no expediente. Serviços problemáticos viram aviso, não bloqueio.
export function agendaReadiness(input: ReadinessInput): Readiness {
  const s = input.settings;
  const items: ReadinessItem[] = [];

  // Horário por dia, se a empresa usa; senão o único. Datas especiais (feriados) não entram: valem para uma data, não para a prontidão.
  const schedule = s ? { uniform: { days: s.days, open: s.open, close: s.close }, weekly: s.weekly ?? [], exceptions: [] } : null;
  const bookable = schedule ? weekRules(schedule).filter((r) => r.bookable) : [];
  const hoursOk = bookable.length > 0;
  items.push({
    key: "horario", ok: hoursOk, fix: "atendimento", action: "Definir dias e horários", title: "Dias e horário de atendimento",
    detail: hoursOk
      ? `${describeWeek(schedule!)}.`
      : s?.weekly?.length
        ? "Nenhum dia da semana está aberto para agendamento. Abra ao menos um dia nos horários por dia."
        : !s || s.days.length === 0
          ? "Marque ao menos um dia da semana em que a empresa atende."
          : "O horário de fechamento precisa ser depois do horário de abertura.",
  });

  const hasOfferings = input.offerings.length > 0;
  items.push({
    key: "servico", ok: hasOfferings, fix: "cadastros", action: "Cadastrar serviço", title: "Pelo menos um serviço que dá para agendar",
    detail: hasOfferings
      ? `${input.offerings.length === 1 ? "1 serviço ativo e agendável" : `${input.offerings.length} serviços ativos e agendáveis`}.`
      : "Cadastre um serviço (nome e duração) e deixe-o ativo e marcado como agendável. Um já basta para começar.",
  });

  const hasPros = input.professionals.length > 0;
  items.push({
    key: "profissional", ok: hasPros, fix: "cadastros", action: "Cadastrar profissional", title: "Pelo menos um profissional atendendo",
    detail: hasPros
      ? `${input.professionals.length === 1 ? "1 profissional ativo" : `${input.professionals.length} profissionais ativos`}.`
      : "Cadastre quem atende (pode ser você) e deixe a situação como “Atendendo”. Cada horário da agenda pertence a um profissional.",
  });

  const alerts: ServiceAlert[] = [];
  // Só faz sentido cruzar os cadastros quando os três itens básicos estão certos.
  if (hasOfferings && hasPros && hoursOk) {
    const active = new Set(input.professionals.map((p) => p.id));
    const window = Math.max(...bookable.map((r) => minutesOf(r.bookUntil) - minutesOf(r.bookFrom)));
    let valid = 0, noPro = 0, tooLong = 0;
    for (const o of input.offerings) {
      const linked = input.links.filter((l) => l.offering_id === o.id).map((l) => l.professional_id);
      const doable = !linked.length || linked.some((id) => active.has(id));
      const fits = (o.durationMin ?? DEFAULT_DURATION) <= window;
      const name = o.name ?? "Serviço";
      if (doable && fits) valid++;
      // Um serviço sem profissional ativo é alertado por isso; o de duração, só se tiver quem faça.
      else if (!doable) { noPro++; alerts.push({ offeringId: o.id, name, kind: "sem_profissional", message: `${name}: os profissionais ligados a ele não estão atendendo. Ative um deles ou ligue o serviço a outro profissional.` }); }
      else { tooLong++; alerts.push({ offeringId: o.id, name, kind: "maior_que_expediente", message: `${name}: dura ${o.durationMin ?? DEFAULT_DURATION} min e o maior horário de agendamento do dia é de ${Math.floor(window / 60) ? `${Math.floor(window / 60)} h${window % 60 ? ` ${window % 60} min` : ""}` : `${window} min`}. Amplie o horário ou encurte o serviço.` }); }
    }
    items.push({
      key: "combinacao", ok: valid > 0, fix: noPro >= tooLong ? "cadastros" : "atendimento", action: noPro >= tooLong ? "Revisar quem faz cada serviço" : "Ajustar o expediente",
      title: "Um serviço que alguém atende dentro do expediente",
      detail: valid > 0
        ? `${valid === 1 ? "1 serviço está" : `${valid} serviços estão`} pronto${valid === 1 ? "" : "s"} para receber agendamentos${alerts.length ? `; ${alerts.length === 1 ? "1 precisa" : `${alerts.length} precisam`} de atenção (veja abaixo)` : ""}.`
        : noPro && tooLong
          ? "Nenhum serviço está pronto: uns não têm profissional atendendo e os outros são mais longos que o expediente."
          : noPro
            ? "Os serviços estão ligados a profissionais que não estão atendendo. Ative um deles ou ligue o serviço a outro profissional."
            : "Todos os serviços são mais longos que o expediente. Amplie o horário de atendimento ou encurte a duração do serviço.",
    });
  }

  return { ready: items.every((i) => i.ok), items, alerts, online: { enabled: s?.bookingEnabled ?? false, needsApproval: s?.needsApproval ?? true } };
}

// ---- Por que não há horário ------------------------------------------------------------------------------

export type NoSlotsInput = {
  settings: { days: number[]; open: string; close: string; step: number; notice: number; maxDays: number };
  /** Horários por dia e datas especiais. Ausente = só o horário único de `settings`. */
  schedule?: Schedule;
  day: string; // AAAA-MM-DD
  today: string; // AAAA-MM-DD (Brasília)
  nowMs: number;
  durationMin: number;
  /** Profissionais ativos que fazem o serviço (sem filtro de profissional). */
  servicePros: number;
  /** Profissional escolhido no formulário, se houver, e se ele faz o serviço. */
  chosenPro: { doesService: boolean } | null;
  /** Existe horário só "segurado" por alguém no agendamento online. */
  anyHeld: boolean;
};

export type NoSlotsReason = { code: "sem_profissional" | "profissional_nao_faz" | "data_passada" | "dia_fechado" | "data_fechada" | "fora_da_janela" | "servico_maior" | "antecedencia" | "reservado" | "ocupado"; message: string };

// Descarta, na ordem, cada causa que dá para provar com os dados. O que sobra é "tudo ocupado": a conta de
// horários (booking.ts) só deixa de oferecer um horário por antecedência, por conflito ou por reserva de outro.
export function explainNoSlots(i: NoSlotsInput): NoSlotsReason {
  const { settings: s } = i;
  if (i.servicePros === 0) return { code: "sem_profissional", message: "Nenhum profissional ativo está habilitado para esse serviço. Ajuste em Configurações › Serviços e profissionais." };
  if (i.chosenPro && !i.chosenPro.doesService) return { code: "profissional_nao_faz", message: "Esse profissional não está habilitado para esse serviço. Escolha outro ou deixe em “Qualquer um livre”." };
  if (i.day < i.today) return { code: "data_passada", message: "Essa data já passou." };
  const weekday = weekdayOf(i.day);
  const schedule = i.schedule ?? uniformSchedule(s.days, s.open, s.close);
  const rule = ruleFor(schedule, i.day);
  if (!rule.isOpen) {
    if (rule.closedReason === "data_fechada") return { code: "data_fechada", message: `A empresa está fechada em ${i.day.slice(8)}/${i.day.slice(5, 7)}${rule.label ? ` (${rule.label})` : ""}.` };
    return { code: "dia_fechado", message: `A empresa não atende em ${WEEK_LONG[weekday]} (atendimento: ${describeWeek(schedule)}).` };
  }
  if (daysBetween(i.today, i.day) > s.maxDays) return { code: "fora_da_janela", message: `A agenda aceita marcações até ${s.maxDays} dias à frente. Essa data está além.` };
  const open = minutesOf(rule.bookFrom), close = minutesOf(rule.bookUntil);
  if (i.durationMin > close - open) return { code: "servico_maior", message: `Esse serviço dura ${i.durationMin} min e o horário de agendamento desse dia (${rule.bookFrom} às ${rule.bookUntil}) é mais curto.` };
  const earliest = i.nowMs + s.notice * 3600000;
  let remaining = 0;
  for (let m = open; m + i.durationMin <= close; m += s.step) {
    if (Date.parse(`${i.day}T${pad(Math.floor(m / 60))}:${pad(m % 60)}:00-03:00`) >= earliest) remaining++;
  }
  if (remaining === 0) return { code: "antecedencia", message: `Os horários desse dia estão antes da antecedência mínima de ${s.notice} h.` };
  if (i.anyHeld) return { code: "reservado", message: "Os horários que sobram estão reservados por clientes no agendamento online (a reserva dura 5 minutos)." };
  return { code: "ocupado", message: i.chosenPro ? "Esse profissional está com a agenda cheia nesse dia." : "Todos os profissionais estão ocupados nesse dia." };
}

// ---- Horário digitado fora do expediente -----------------------------------------------------------------

// Aviso (não bloqueio): bloqueios manuais fora do expediente continuam permitidos.
export function outsideHours(
  hours: { days: number[]; open: string; close: string },
  day: string, time: string, durationMin: number | null,
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const weekday = weekdayOf(day);
  if (!hours.days.includes(weekday)) return `${WEEK_LONG[weekday][0].toUpperCase()}${WEEK_LONG[weekday].slice(1)} não é dia de atendimento (${formatDays(hours.days)}).`;
  const open = minutesOf(hhmm(hours.open)), close = minutesOf(hhmm(hours.close)), at = minutesOf(time);
  if (at < open || at >= close) return `${time} está fora do expediente (${hhmm(hours.open)} às ${hhmm(hours.close)}).`;
  if (durationMin && at + durationMin > close) return `Com ${durationMin} min de duração, esse horário termina depois do fechamento (${hhmm(hours.close)}).`;
  return null;
}

// ---- Busca de contato -------------------------------------------------------------------------------------

export type PickableContact = { id: string; name: string | null; phone?: string | null };

const plain = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// Procura por nome (sem acento, em qualquer parte) ou por telefone (a partir de 3 dígitos). Começar pelo termo vem primeiro.
export function filterContacts<T extends PickableContact>(contacts: T[], query: string, limit = 8): T[] {
  const q = plain(query);
  const digits = query.replace(/\D/g, "");
  if (!q) return [];
  const scored: { c: T; rank: number }[] = [];
  for (const c of contacts) {
    const name = plain(c.name ?? "");
    const byName = name.includes(q);
    const byPhone = digits.length >= 3 && (c.phone ?? "").replace(/\D/g, "").includes(digits);
    if (byName || byPhone) scored.push({ c, rank: name.startsWith(q) ? 0 : byName ? 1 : 2 });
  }
  return scored.sort((a, b) => a.rank - b.rank || (a.c.name ?? "").localeCompare(b.c.name ?? "", "pt-BR")).slice(0, limit).map((s) => s.c);
}
