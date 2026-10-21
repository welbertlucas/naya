import "server-only";
import { DEFAULT_BOOKING_DAYS } from "@/lib/agenda-ui";
import { ruleFor, type ExceptionRow, type Schedule, type WeeklyRow } from "@/lib/schedule-rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { moduleAllowed } from "@/lib/module-access-data";

// Agendamento online (portado do Motriz): serviços, profissionais, dias e horários livres.
// A página é pública e lê com a chave do servidor. Horários "segurados" por outra pessoa (reserva de 5 min) ficam indisponíveis.

const TZ = "America/Sao_Paulo";
export const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const pad = (n: number) => String(n).padStart(2, "0");
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const spIso = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00-03:00`).toISOString();
export const todayIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: TZ });
export const HOLD_MINUTES = 5;

export type BookingConfig = NonNullable<Awaited<ReturnType<typeof bookingConfig>>>;

export async function bookingConfig(slug: string) {
  const admin = createAdminClient();
  const { data: client } = await admin.from("clients").select("id, slug, name, phone").eq("slug", slug).maybeSingle();
  if (!client) return null;
  // Agenda como módulo comercial: com o módulo desligado (enforcement = on) o agendamento online fica indisponível, como se estivesse desligado.
  const [agendaOn, { data: s }, { data: offerings }, { data: pros }, { data: links }, { data: weekly }, { data: exceptions }] = await Promise.all([
    moduleAllowed(client.id, "agenda", "booking:config"),
    admin.from("client_settings").select("booking_enabled, booking_needs_approval, booking_days, booking_open, booking_close, booking_step, booking_notice_hours, booking_max_days").eq("client_id", client.id).maybeSingle(),
    admin.from("offerings").select("id, name, description, duration_min, price, promo_price, promo_until").eq("client_id", client.id).eq("active", true).eq("bookable", true).order("sort").order("name"),
    admin.from("professionals").select("id, name, role").eq("client_id", client.id).eq("active", true).order("name"),
    admin.from("professional_offerings").select("professional_id, offering_id").eq("client_id", client.id),
    // Horários por dia e datas especiais (de hoje em diante). Sem linhas, vale o horário único de client_settings.
    admin.from("business_hours").select("weekday, is_open, open_time, close_time, book_from, book_until").eq("client_id", client.id),
    admin.from("business_exceptions").select("day, kind, label, open_time, close_time, book_from, book_until").eq("client_id", client.id).gte("day", todayIso()),
  ]);
  const today = todayIso();
  const settings = {
    enabled: (s?.booking_enabled ?? false) && agendaOn, needsApproval: s?.booking_needs_approval ?? true, days: (s?.booking_days ?? DEFAULT_BOOKING_DAYS) as number[],
    open: String(s?.booking_open ?? "09:00").slice(0, 5), close: String(s?.booking_close ?? "18:00").slice(0, 5),
    step: s?.booking_step ?? 30, notice: s?.booking_notice_hours ?? 2, maxDays: s?.booking_max_days ?? 30,
  };
  const schedule: Schedule = {
    uniform: { days: settings.days, open: settings.open, close: settings.close },
    weekly: (weekly ?? []).map((r): WeeklyRow => ({ weekday: r.weekday, isOpen: r.is_open, open: r.open_time, close: r.close_time, bookFrom: r.book_from, bookUntil: r.book_until })),
    exceptions: (exceptions ?? []).map((e): ExceptionRow => ({ day: e.day, kind: e.kind as ExceptionRow["kind"], label: e.label, open: e.open_time, close: e.close_time, bookFrom: e.book_from, bookUntil: e.book_until })),
  };
  return {
    client,
    settings,
    schedule,
    offerings: (offerings ?? []).map((o) => {
      const promo = o.promo_price !== null && (!o.promo_until || o.promo_until >= today);
      return { ...o, duration: o.duration_min ?? 60, price: o.price === null ? null : Number(promo ? o.promo_price : o.price) };
    }),
    professionals: pros ?? [],
    // Quem faz cada serviço (sem vínculo, qualquer um).
    whoDoes: (offeringId: string) => {
      const linked = (links ?? []).filter((l) => l.offering_id === offeringId).map((l) => l.professional_id);
      return (pros ?? []).filter((p) => !linked.length || linked.includes(p.id));
    },
  };
}

// Próximos dias em que a empresa atende pelo agendamento online.
export function openDays(cfg: BookingConfig, count = 14) {
  const out: string[] = [];
  const start = todayIso();
  for (let i = 0; out.length < count && i <= cfg.settings.maxDays; i++) {
    const day = new Date(Date.parse(`${start}T15:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
    if (ruleFor(cfg.schedule, day).bookable) out.push(day);
  }
  return out;
}

export type Slot = { time: string; professionalId: string | null; held: boolean };

// Horários do dia: livres (com quem) e os segurados agora por outra pessoa.
export async function daySlots(cfg: BookingConfig, offeringId: string, day: string, professionalId: string | null, myToken: string | null): Promise<Slot[]> {
  const o = cfg.offerings.find((x) => x.id === offeringId);
  if (!o || !openDays(cfg, 400).includes(day)) return [];
  const pros = cfg.whoDoes(offeringId).filter((p) => !professionalId || p.id === professionalId);
  if (!pros.length) return [];
  const admin = createAdminClient();
  const ids = pros.map((p) => p.id);
  const [{ data: busy }, { data: holds }] = await Promise.all([
    admin.from("appointments").select("professional_id, starts_at, ends_at").eq("client_id", cfg.client.id).neq("status", "cancelado").in("professional_id", ids)
      .lt("starts_at", spIso(day, "23:59")).gt("ends_at", spIso(day, "00:00")),
    admin.from("booking_holds").select("professional_id, starts_at, ends_at, token").eq("client_id", cfg.client.id).in("professional_id", ids).gt("expires_at", new Date().toISOString())
      .lt("starts_at", spIso(day, "23:59")).gt("ends_at", spIso(day, "00:00")),
  ]);
  const earliest = Date.now() + cfg.settings.notice * 3600000;
  const overlaps = (rows: { professional_id: string; starts_at: string; ends_at: string }[], p: string, start: number, end: number) =>
    rows.some((b) => b.professional_id === p && Date.parse(b.starts_at) < end && Date.parse(b.ends_at) > start);
  const out: Slot[] = [];
  // Janela de agendamento do dia (horário da semana ou data especial; sem nenhum, o horário único).
  const rule = ruleFor(cfg.schedule, day);
  for (let m = minutes(rule.bookFrom); m + o.duration <= minutes(rule.bookUntil); m += cfg.settings.step) {
    const time = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
    const start = Date.parse(spIso(day, time)), end = start + o.duration * 60000;
    if (start < earliest) continue;
    const others = (holds ?? []).filter((h) => h.token !== myToken);
    const free = pros.find((p) => !overlaps(busy ?? [], p.id, start, end) && !overlaps(others, p.id, start, end));
    if (free) out.push({ time, professionalId: free.id, held: false });
    else if (pros.some((p) => !overlaps(busy ?? [], p.id, start, end))) out.push({ time, professionalId: null, held: true });
  }
  return out;
}

// Quantas pessoas estão escolhendo horário agora (reservas ativas).
export async function watchingNow(clientId: string) {
  const { count } = await createAdminClient().from("booking_holds").select("id", { count: "exact", head: true }).eq("client_id", clientId).gt("expires_at", new Date().toISOString());
  return count ?? 0;
}

export type Demand = { busyWeekday: (dow: number) => boolean; busyHour: (dow: number, hour: number) => boolean };
const DEMAND_DAYS = 120;
// Só sinaliza "concorrido" com histórico de verdade: poucos agendamentos ainda não provam nada.
const MIN_SAMPLE = 15;

// Dias/horários que mais lotam de verdade (agendamentos reais dos últimos meses, função public.booking_demand).
// Sem amostra suficiente, não sinaliza nada (evita "concorrido" com 2 ou 3 agendamentos).
export async function demandInfo(clientId: string): Promise<Demand> {
  const none: Demand = { busyWeekday: () => false, busyHour: () => false };
  const { data } = await createAdminClient().rpc("booking_demand", {
    target: clientId,
    date_from: new Date(Date.now() - DEMAND_DAYS * 86400000).toISOString(),
    date_to: new Date().toISOString(),
  });
  const rows = (data ?? []) as { dow: number; hour: number; bookings: number }[];
  const total = rows.reduce((sum, r) => sum + Number(r.bookings), 0);
  if (total < MIN_SAMPLE) return none;
  const perDay = new Map<number, number>();
  const peakByDay = new Map<number, number>();
  for (const r of rows) {
    const n = Number(r.bookings);
    perDay.set(r.dow, (perDay.get(r.dow) ?? 0) + n);
    peakByDay.set(r.dow, Math.max(peakByDay.get(r.dow) ?? 0, n));
  }
  const avg = [...perDay.values()].reduce((a, b) => a + b, 0) / perDay.size;
  const busyWeekday = (dow: number) => (perDay.get(dow) ?? 0) >= 4 && (perDay.get(dow) ?? 0) >= avg * 1.3;
  const busyHour = (dow: number, hour: number) => {
    const n = Number(rows.find((r) => r.dow === dow && r.hour === hour)?.bookings ?? 0);
    const peak = peakByDay.get(dow) ?? 0;
    return peak >= 3 && n >= Math.max(2, peak * 0.7);
  };
  return { busyWeekday, busyHour };
}
