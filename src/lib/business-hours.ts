import "server-only";
import type { BusinessHours } from "@/lib/core-rules";
import type { ExceptionRow, WeeklyRow } from "@/lib/schedule-rules";

// Horário de funcionamento para as automações (lembrete, confirmação, NPS, aviso de encerramento, mensagens da IA).
// Parte do resumo em client_settings e acrescenta os horários por dia e os feriados, quando a empresa os usa.
// Qualquer falha na leitura (tabela ainda sem migrar, banco indisponível) cai no horário único: o mesmo comportamento de antes.
type Settings = { booking_days: number[]; booking_open: string; booking_close: string };
type Db = { from: (table: string) => unknown };

const DAY_MS = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function loadBusinessHours(db: Db, clientId: string, s: Settings, now: Date = new Date()): Promise<BusinessHours> {
  const uniform: BusinessHours = { days: s.booking_days, open: s.booking_open, close: s.booking_close };
  try {
    // Datas especiais só das que importam agora: o adiamento (nextAllowedSend) olha poucos dias à frente.
    const from = iso(new Date(now.getTime() - DAY_MS)), to = iso(new Date(now.getTime() + 8 * DAY_MS));
    const q = db as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => PromiseLike<{ data: unknown }> & { gte: (k: string, v: string) => { lte: (k: string, v: string) => PromiseLike<{ data: unknown }> } } } } };
    const [{ data: weekly }, { data: exceptions }] = await Promise.all([
      q.from("business_hours").select("weekday, is_open, open_time, close_time, book_from, book_until").eq("client_id", clientId),
      q.from("business_exceptions").select("day, kind, label, open_time, close_time, book_from, book_until").eq("client_id", clientId).gte("day", from).lte("day", to),
    ]);
    const w = (Array.isArray(weekly) ? weekly : []) as { weekday: number; is_open: boolean; open_time: string; close_time: string; book_from: string | null; book_until: string | null }[];
    const e = (Array.isArray(exceptions) ? exceptions : []) as { day: string; kind: string; label: string | null; open_time: string | null; close_time: string | null; book_from: string | null; book_until: string | null }[];
    return {
      ...uniform,
      weekly: w.map((r): WeeklyRow => ({ weekday: r.weekday, isOpen: r.is_open, open: r.open_time, close: r.close_time, bookFrom: r.book_from, bookUntil: r.book_until })),
      exceptions: e.map((r): ExceptionRow => ({ day: r.day, kind: r.kind === "horario_especial" ? "horario_especial" : "fechado", label: r.label, open: r.open_time, close: r.close_time, bookFrom: r.book_from, bookUntil: r.book_until })),
    };
  } catch {
    return uniform;
  }
}
